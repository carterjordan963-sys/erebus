'use strict';

/**
 * 6.0 feature modules: the message template designer (master prompt 4.6),
 * temporary roles and the diagnostics center.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, close, migrate, db } = require('../src/db/connection');
const templates = require('../src/systems/templates');
const tempRoles = require('../src/systems/tempRoles');
const diagnostics = require('../src/systems/diagnostics');
const ui = require('../src/ui/components');
const { UserError } = require('../src/core/errors');
const { fakeServer } = require('./helpers/fakeDiscord');

const id = (n) => String(10n ** 17n + BigInt(n));
const ACTOR = id(9301);

test.beforeEach(() => {
  connect(':memory:');
  migrate({ backup: false });
});
test.afterEach(() => close());

const shownText = (body) => {
  const out = [];
  ui.walk(body.components, (component) => { if (component.type === ui.TYPES.TEXT_DISPLAY) out.push(component.content); });
  return out.join('\n');
};

/* ------------------------------------------------------------- templates */

test('templates are validated before they are saved', () => {
  const save = (fields) => templates.save(id(1), 'weekly', { tone: 'brand', actorId: ACTOR, ...fields });
  assert.throws(() => save({ title: '', body: 'x' }), UserError);
  assert.throws(() => save({ title: 'T', body: 'x', linkLabel: 'Open' }), /both its text and its address/);
  assert.throws(() => save({ title: 'T', body: 'x', linkLabel: 'Open', linkUrl: 'http://example.com' }), /https:\/\//);
  assert.throws(() => save({ title: 'T', body: 'Welcome to {servr}!' }), /Unknown placeholder \{servr\}. Available: \{server\}/);
  assert.throws(() => save({ title: 'T', body: 'x', tone: 'neon' }), /Tone must be one of/);
  assert.throws(() => templates.save(id(1), 'Bad Name!', { title: 'T', body: 'x', tone: 'brand', actorId: ACTOR }), /lowercase letters/);
  const row = save({ title: 'Welcome to {server}', body: 'We are {member_count} strong. Questions? Ask {owner}.', footer: 'Posted by the team' });
  assert.equal(row.name, 'weekly');
});

test('placeholders are filled per server, mentions never ping, and the hash follows the content', () => {
  const server = fakeServer();
  const row = templates.save(server.guildId, 'welcome', {
    title: 'Welcome to {server}', body: 'We are {member_count} strong. Questions? Ask {owner}.', tone: 'info', actorId: ACTOR,
  });
  const { body, hash } = templates.render(row, server.guild);
  const shown = shownText(body);
  assert.match(shown, /Welcome to Test server/);
  assert.match(shown, /We are 120 strong/);
  assert.match(shown, new RegExp(`<@${server.ownerId}>`));
  assert.deepEqual(body.allowedMentions, { parse: [] });
  assert.ok(body.flags & ui.FLAGS.IS_COMPONENTS_V2);
  assert.equal(templates.render(row, server.guild).hash, hash, 'stable for the same input');
  server.guild.memberCount = 121;
  assert.notEqual(templates.render(row, server.guild).hash, hash, 'a changed value is an update');
});

test('a template can be duplicated under a new name; its published copies stay with the original', async () => {
  const server = fakeServer();
  const channel = server.addChannel({ visibleTo: [server.guildId] });
  templates.save(server.guildId, 'rules-short', { title: 'Rules', body: 'Be kind.', tone: 'brand', linkLabel: 'Full rules', linkUrl: 'https://example.com/rules', actorId: ACTOR });
  await templates.publish(server.guild, 'rules-short', channel, ACTOR);
  const copy = templates.duplicate(server.guildId, 'rules-short', 'rules-long', ACTOR);
  assert.equal(copy.body, 'Be kind.');
  assert.equal(copy.link_url, 'https://example.com/rules');
  const listed = Object.fromEntries(templates.list(server.guildId).map((row) => [row.name, row.copies]));
  assert.deepEqual(listed, { 'rules-long': 0, 'rules-short': 1 });
  assert.throws(() => templates.duplicate(server.guildId, 'rules-short', 'rules-long', ACTOR), /already exists/);
  assert.throws(() => templates.duplicate(server.guildId, 'missing', 'other', ACTOR), /no template called/);
});

test('publish, update in place, report deleted copies and re-post them on request', async () => {
  const server = fakeServer();
  const channel = server.addChannel({ visibleTo: [server.guildId] });
  templates.save(server.guildId, 'news', { title: 'News', body: 'First edition.', tone: 'brand', actorId: ACTOR });
  const message = await templates.publish(server.guild, 'news', channel, ACTOR);
  const status = () => db().prepare('SELECT status, message_id FROM managed_messages').get();
  assert.equal(status().status, 'CURRENT');

  assert.deepEqual((await templates.refresh(server.guild, 'news', ACTOR)).map((r) => r.status), ['CURRENT']);
  assert.equal(server.log.edits, 0, 'an unchanged copy is not edited');

  templates.save(server.guildId, 'news', { title: 'News', body: 'Second edition.', tone: 'brand', actorId: ACTOR });
  assert.deepEqual((await templates.refresh(server.guild, 'news', ACTOR)).map((r) => r.status), ['UPDATED']);
  assert.equal(channel.store.size, 1, 'edited in place');
  assert.match(JSON.stringify(channel.store.get(message.id).components), /Second edition/);

  channel.store.clear();
  assert.deepEqual((await templates.refresh(server.guild, 'news', ACTOR)).map((r) => r.status), ['MESSAGE_DELETED']);
  assert.equal(channel.store.size, 0, 'nothing is re-posted unless asked');
  const [reposted] = await templates.refresh(server.guild, 'news', ACTOR, { repost: true });
  assert.equal(reposted.status, 'REPUBLISHED');
  assert.equal(channel.store.size, 1);
  assert.equal(status().message_id, reposted.messageId);
  assert.deepEqual((await templates.refresh(server.guild, 'news', ACTOR)).map((r) => r.status), ['CURRENT']);

  server.guild.channels.cache.delete(channel.id);
  assert.deepEqual((await templates.refresh(server.guild, 'news', ACTOR)).map((r) => r.status), ['DESTINATION_INVALID']);
});

test('publishing refuses a channel EREBUS cannot post in, and names the missing permission', async () => {
  const server = fakeServer();
  const channel = server.addChannel({ visibleTo: [server.guildId], botPermissions: ['ViewChannel', 'SendMessages'] });
  templates.save(server.guildId, 'news', { title: 'News', body: 'x', tone: 'brand', actorId: ACTOR });
  await assert.rejects(templates.publish(server.guild, 'news', channel, ACTOR), /EmbedLinks/);
  assert.equal(channel.store.size, 0);
});

/* ---------------------------------------------------------- temp roles */

test('temporary roles are removed when due, survive restarts and record failures', async () => {
  const GUILD = id(9310);
  const ROLE = id(9311);
  const removed = [];
  const member = (userId) => ({ id: userId, roles: { cache: new Map([[ROLE, { id: ROLE }]]), remove: async (roleId) => { removed.push([userId, roleId]); } } });
  const guild = { id: GUILD, members: { fetch: async (userId) => member(userId) } };
  const client = { guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => { throw new Error('Unknown Guild'); } } };
  const insert = db().prepare(`INSERT INTO temp_roles (guild_id, user_id, role_id, granted_by, expires_at, status, created_at) VALUES (?, ?, ?, ?, ?, 'active', ?)`);
  const now = Date.now();
  insert.run(GUILD, id(9320), ROLE, ACTOR, now - 1000, now - 5000);
  insert.run(id(9399), id(9321), ROLE, ACTOR, now - 1000, now - 5000);
  insert.run(GUILD, id(9322), ROLE, ACTOR, now + 3_600_000, now);

  const result = await tempRoles.sweep(client, now);
  assert.deepEqual(result, { due: 2, expired: 1 });
  assert.deepEqual(removed, [[id(9320), ROLE]]);
  const rows = Object.fromEntries(db().prepare('SELECT user_id, status, error FROM temp_roles').all().map((row) => [row.user_id, row]));
  assert.equal(rows[id(9320)].status, 'expired');
  assert.equal(rows[id(9321)].status, 'failed');
  assert.match(rows[id(9321)].error, /no longer in that server/);
  assert.equal(rows[id(9322)].status, 'active', 'not due yet');
  assert.deepEqual(await tempRoles.sweep(client, now), { due: 0, expired: 0 }, 'nothing runs twice');
});

/* ---------------------------------------------------------- diagnostics */

test('diagnostics report the database without exposing paths or secrets', () => {
  const info = diagnostics.databaseInfo();
  const serialized = JSON.stringify(info);
  assert.ok(!/[A-Za-z]:[\\/]|\/(?:home|Users)\//.test(serialized), `a filesystem path leaked: ${serialized}`);
  // The field reports the newest recorded migration: past the 5.4.1 baseline
  // (025_platform_foundation) and never a hard-coded id that a later migration breaks.
  const latest = info.latestMigration?.id;
  assert.ok(latest, 'the diagnostics name the latest migration');
  const known = require('../src/db/connection').migrationFiles().map((migration) => migration.id);
  assert.ok(known.includes(latest), `the reported migration ${latest} is a real migration file`);
  assert.ok(latest.localeCompare('025_platform_foundation') >= 0, `the database is past the 5.4.1 baseline, got ${latest}`);
  const check = diagnostics.checkDatabase();
  assert.ok(check);
});

/* ------------------------------------------------------- backup restore */

test('a backup restore applies only through its own confirmation, for the owner who opened it', async () => {
  require('./helpers/runtime').mountOnce();
  const interactions = require('../src/core/interactions');
  const sessions = require('../src/core/sessions');
  const settings = require('../src/core/settings');
  const { AuthorizationError } = require('../src/core/errors');
  const GUILD = id(9401);
  const OWNER = id(9402);
  const ADMIN = id(9403);
  const ADMIN_ROLE = id(9404);
  settings.set(GUILD, 'admin.roles', [ADMIN_ROLE]);
  const click = (customId, userId, roles = []) => ({
    customId,
    guild: { id: GUILD, ownerId: OWNER },
    guildId: GUILD,
    user: { id: userId },
    member: { id: userId, roles: { cache: new Map(roles.map((role) => [role, { id: role }])) } },
    isChatInputCommand: () => false,
    isAutocomplete: () => false,
    isButton: () => true,
    isAnySelectMenu: () => false,
    isModalSubmit: () => false,
    deferUpdate: async () => {},
    editReply: async () => {},
  });
  const sid = sessions.create({ guildId: GUILD, userId: OWNER, action: 'backup.restore', target: '7' });

  await assert.rejects(interactions.dispatch(click(`e3:backup:apply:${sid}`, ADMIN, [ADMIN_ROLE])), AuthorizationError,
    'Administrators cannot apply a restore, even holding the session ID');
  await assert.rejects(interactions.dispatch(click('e3:backup:apply:7', OWNER)), /no longer valid/,
    'a button carrying a backup ID instead of a session is refused');
  await interactions.dispatch(click(`e3:backup:cancel:${sid}`, OWNER));
  await assert.rejects(interactions.dispatch(click(`e3:backup:apply:${sid}`, OWNER)), /already been used/,
    'a cancelled preview cannot be applied');
});
