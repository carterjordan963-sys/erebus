'use strict';

/**
 * Panel reconciliation against an in-memory Discord.
 *
 * The 5.x defect this guards against: a panel was reported "ok" while the
 * old design stayed posted, because only a version number was compared.
 * In 6.0 the stored content hash, design version and renderer version must
 * all match what would be rendered now, or the message is edited in place
 * (never re-posted as a duplicate), and the result is read back.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, close, migrate, db } = require('../src/db/connection');
const settings = require('../src/core/settings');
const locks = require('../src/core/locks');
const reconciler = require('../src/panels/reconciler');
const definitions = require('../src/panels/definitions');
const { DESIGN_VERSION, RENDERER_VERSION } = require('../src/ui/tokens');
const { fakeServer, discordError } = require('./helpers/fakeDiscord');

const { STATUS } = reconciler;
let server;
let channel;

test.beforeEach(() => {
  connect(':memory:');
  migrate({ backup: false });
  server = fakeServer();
  channel = server.addChannel({ name: 'support', visibleTo: [server.guildId] });
});
test.afterEach(() => close());

const sync = (key = 'support', options = {}) => reconciler.syncOne(server.client, server.guildId, key, options);
const stored = (key = 'support') => reconciler.row(server.guildId, key);

test('first sync posts once, records the design it published and a verified deployment', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  assert.equal(await sync(), STATUS.CREATED);
  assert.equal(channel.store.size, 1);
  const row = stored();
  assert.ok(row.message_id);
  assert.equal(row.design_version, DESIGN_VERSION);
  assert.equal(Number(row.renderer_version), RENDERER_VERSION);
  assert.equal(Number(row.version), definitions.support.version);
  assert.ok(row.content_hash);
  assert.equal(row.status, STATUS.CREATED);
  const [deployment] = reconciler.deployments(server.guildId, 'support');
  assert.equal(deployment.status, STATUS.CREATED);
  assert.equal(deployment.verified, 1, 'the posted message matched the rendered design');
  const posted = channel.store.get(row.message_id);
  assert.ok(posted.flags.bitfield & (1 << 15), 'posted as Components V2');
});

test('an unchanged panel is CURRENT and is not touched', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  await sync();
  assert.equal(await sync(), STATUS.CURRENT);
  assert.equal(await sync(), STATUS.CURRENT);
  assert.equal(server.log.sent, 1);
  assert.equal(server.log.edits, 0);
  assert.equal(reconciler.deployments(server.guildId, 'support').length, 1, 'CURRENT checks do not add deployment rows');
});

test('a message left from the 5.x design is detected and edited in place, not duplicated', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  await sync();
  const messageId = stored().message_id;
  // What a 5.4.1 database looks like after the upgrade: old design, old hash.
  db().prepare(`UPDATE panels SET design_version = '5.4.1', renderer_version = 1, content_hash = 'legacy' WHERE guild_id = ? AND panel_key = 'support'`).run(server.guildId);

  const [auditBefore] = (await reconciler.audit(server.client, server.guildId)).filter((entry) => entry.key === 'support');
  assert.equal(auditBefore.status, STATUS.UPDATE_REQUIRED, 'the read-only audit does not call a stale panel current');

  assert.equal(await sync(), STATUS.UPDATED);
  assert.equal(channel.store.size, 1, 'no second copy was posted');
  assert.equal(stored().message_id, messageId, 'the same message was edited');
  assert.equal(stored().design_version, DESIGN_VERSION);
  const [deployment] = reconciler.deployments(server.guildId, 'support');
  assert.equal(deployment.status, STATUS.UPDATED);
  assert.equal(deployment.previous_design, '5.4.1');
  assert.equal(deployment.verified, 1);
  assert.equal(await sync(), STATUS.CURRENT);
});

test('a legacy embed message (not Components V2) is replaced in place even if the hash matches', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  await sync();
  const message = channel.store.get(stored().message_id);
  message.flags = { bitfield: 0 };
  assert.equal(await sync(), STATUS.UPDATED);
  assert.ok(message.flags.bitfield & (1 << 15));
});

test('a content change (new rules text) updates the posted message', async () => {
  reconciler.bind(server.guildId, 'rules', channel.id);
  assert.equal(await sync('rules'), STATUS.CREATED);
  const before = stored('rules').content_hash;
  settings.set(server.guildId, 'rules.text', 'Be respectful.\nNo spam or advertising.\nKeep it in English.');
  assert.equal(await sync('rules'), STATUS.UPDATED);
  assert.notEqual(stored('rules').content_hash, before);
  const shown = JSON.stringify(channel.store.get(stored('rules').message_id).components);
  assert.match(shown, /No spam or advertising/);
});

test('a deleted message is reported without repair, and re-posted once with repair', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  await sync();
  const oldId = stored().message_id;
  channel.store.clear();
  assert.equal(await sync('support', { repair: false }), STATUS.MESSAGE_DELETED);
  assert.equal(server.log.sent, 1, 'nothing was posted without repair');
  assert.equal(stored().last_error_code, 'UNKNOWN_MESSAGE');
  assert.equal(await sync('support', { repair: true }), STATUS.CREATED);
  assert.equal(channel.store.size, 1);
  assert.notEqual(stored().message_id, oldId);
});

test('a message EREBUS did not post is never edited', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  const foreign = channel.postAs('123456789012345678', { components: [] });
  db().prepare(`UPDATE panels SET message_id = ? WHERE guild_id = ? AND panel_key = 'support'`).run(foreign.id, server.guildId);
  assert.equal(await sync(), STATUS.DESTINATION_INVALID);
  assert.equal(stored().last_error_code, 'FOREIGN_MESSAGE');
  assert.equal(server.log.edits, 0);
});

test('missing permissions, a deleted channel and Discord failures are reported truthfully', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  channel.botPermissions.delete('SendMessages');
  assert.equal(await sync(), STATUS.ACCESS_DENIED);
  assert.match(stored().last_error_message, /SendMessages/);
  assert.equal(server.log.sent, 0);

  channel.botPermissions.add('SendMessages');
  channel.failNext.send = discordError(50013, 'Missing Permissions', 403);
  assert.equal(await sync(), STATUS.ACCESS_DENIED);
  channel.failNext.send = discordError('ECONNRESET', 'socket hang up', 0);
  assert.equal(await sync(), STATUS.FAILED_RETRYABLE);
  channel.failNext.send = discordError(50035, 'Invalid Form Body', 400);
  assert.equal(await sync(), STATUS.FAILED_PERMANENT);
  assert.equal(await sync(), STATUS.CREATED, 'the next clean attempt succeeds');

  server.guild.channels.cache.delete(channel.id);
  assert.equal(await sync(), STATUS.DESTINATION_INVALID);
  assert.match(stored().last_error_message, /deleted/);
  const statuses = reconciler.deployments(server.guildId, 'support', 10).map((row) => row.status);
  assert.ok(statuses.includes(STATUS.ACCESS_DENIED) && statuses.includes(STATUS.FAILED_RETRYABLE), 'every failed attempt is recorded');
});

test('an edit that Discord rejects leaves the stored design unchanged', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  await sync();
  db().prepare(`UPDATE panels SET design_version = '5.4.1' WHERE guild_id = ? AND panel_key = 'support'`).run(server.guildId);
  channel.failNext.edit = discordError(50001, 'Missing Access', 403);
  assert.equal(await sync(), STATUS.ACCESS_DENIED);
  assert.equal(stored().design_version, '5.4.1', 'not marked as published');
  assert.equal(await sync(), STATUS.UPDATED);
});

test('a concurrent sync is refused instead of racing', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  assert.ok(locks.claim(`panel-sync:${server.guildId}:support`, 60_000));
  assert.equal(await sync(), STATUS.UPDATE_IN_PROGRESS);
  assert.equal(server.log.sent, 0);
});

test('unconfigured, unknown and retired panels say so', async () => {
  assert.equal(await sync('clips'), STATUS.UNCONFIGURED);
  assert.equal(await sync('not-a-panel'), STATUS.UNKNOWN);
  assert.equal(await sync('verification'), STATUS.RETIRED);
  assert.equal(await sync('__proto__'), STATUS.UNKNOWN);
});

test('the staff panel refuses a channel members can read and names the reason', async () => {
  const STAFF_ROLE = '100000000000000777';
  server.addRole({ id: STAFF_ROLE, name: 'Staff' });
  settings.set(server.guildId, 'staff.roles', [STAFF_ROLE]);
  const open = server.addChannel({ name: 'staff', visibleTo: [server.guildId, STAFF_ROLE] });
  reconciler.bind(server.guildId, 'staff', open.id);
  assert.equal(await sync('staff'), STATUS.PRIVACY_VALIDATION_FAILED);
  assert.equal(open.store.size, 0, 'nothing was posted');
  const reasons = JSON.parse(stored('staff').privacy).map((reason) => reason.code);
  assert.deepEqual(reasons, ['EVERYONE_CAN_VIEW']);

  open.visibleTo.delete(server.guildId);
  assert.equal(await sync('staff'), STATUS.CREATED, 'once private, it publishes');
});

test('moving a panel posts in the new channel and removes the old copy', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  await sync();
  const next = server.addChannel({ name: 'help-desk', visibleTo: [server.guildId] });
  reconciler.bind(server.guildId, 'support', next.id);
  assert.equal(await sync(), STATUS.CREATED);
  assert.equal(next.store.size, 1);
  assert.equal(channel.store.size, 0, 'the old message was deleted');
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM panel_relocations').get().n, 0);
});

test('the audit flags a second copy of a panel posted by EREBUS', async () => {
  reconciler.bind(server.guildId, 'support', channel.id);
  await sync();
  const copy = channel.store.get(stored().message_id);
  channel.postAs(server.botId, { flags: copy.flags.bitfield, components: copy.components });
  const [entry] = (await reconciler.audit(server.client, server.guildId)).filter((item) => item.key === 'support');
  assert.equal(entry.status, STATUS.DUPLICATE_DETECTED);
  assert.equal(entry.duplicates.length, 1);
});

test('every status has a plain-language explanation', () => {
  for (const status of Object.values(STATUS)) {
    const sentence = reconciler.explain(status);
    assert.ok(sentence && sentence !== status, `${status} has no explanation`);
  }
});
