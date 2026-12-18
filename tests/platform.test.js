'use strict';

/**
 * 6.0 platform core: claims, confirmation sessions, module manifests,
 * interaction routing, the gateway event hub, the persistent scheduler,
 * reply presentation, payload validation, the privacy validator and the
 * control center's session guard.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, close, migrate, db } = require('../src/db/connection');
const settings = require('../src/core/settings');
const locks = require('../src/core/locks');
const sessions = require('../src/core/sessions');
const jobs = require('../src/core/jobs');
const interactions = require('../src/core/interactions');
const { defineModule, isManifest, summarize } = require('../src/core/manifest');
const { EventHub, STOP } = require('../src/core/events');
const presentation = require('../src/ui/presentation');
const ui = require('../src/ui/components');
const privacy = require('../src/panels/privacy');
const { ConflictError, UserError, AuthorizationError } = require('../src/core/errors');
const { fakeServer } = require('./helpers/fakeDiscord');

const id = (n) => String(10n ** 17n + BigInt(n));
const GUILD = id(9101);
const USER = id(9102);
const OTHER = id(9103);

test.beforeEach(() => {
  connect(':memory:');
  migrate({ backup: false });
});
test.afterEach(() => close());

/* ----------------------------------------------------------------- locks */

test('a claim is exclusive until released or expired, and withLock always releases', async () => {
  assert.equal(locks.claim('sync:1', 60_000), true);
  assert.equal(locks.claim('sync:1', 60_000), false);
  assert.equal(locks.held('sync:1'), true);
  assert.equal(locks.release('sync:1'), true);
  assert.equal(locks.claim('sync:1'), true);

  db().prepare('UPDATE action_locks SET expires_at = ? WHERE key = ?').run(Date.now() - 1, 'sync:1');
  assert.equal(locks.claim('sync:1'), true, 'an expired claim can be taken over');

  db().prepare('INSERT INTO action_locks (key, created_at) VALUES (?, ?)').run('legacy', Date.now() - 11 * 60_000);
  assert.equal(locks.claim('legacy'), true, 'a 5.x row without expiry counts as a 10-minute claim');

  await assert.rejects(locks.withLock('busy', async () => {
    await assert.rejects(locks.withLock('busy', async () => 'never'), ConflictError);
    throw new Error('inner failure');
  }), /inner failure/);
  assert.equal(locks.held('busy'), false, 'released even when the work throws');
  assert.deepEqual(locks.active('sync').map((row) => row.key), ['sync:1']);
});

test('a short claim never purges a longer claim held elsewhere', () => {
  assert.ok(locks.claim('long', 60 * 60_000));
  assert.ok(locks.claim('short', 1_000));
  locks.purge();
  assert.equal(locks.held('long'), true);
});

/* -------------------------------------------------------------- sessions */

test('a confirmation is consumed once, only by the same person, server, action and target', () => {
  const sid = sessions.create({ guildId: GUILD, userId: USER, action: 'backup.restore', target: 'snapshot-7' });
  const expect = { userId: USER, guildId: GUILD, action: 'backup.restore', target: 'snapshot-7' };
  const refuse = (overrides, code) => assert.throws(() => sessions.consume(sid, { ...expect, ...overrides }), (error) => error instanceof UserError && error.code === code);
  refuse({ userId: OTHER }, 'SESSION_USER');
  refuse({ guildId: id(9199) }, 'SESSION_GUILD');
  refuse({ action: 'backup.delete' }, 'SESSION_ACTION');
  refuse({ target: 'snapshot-8' }, 'SESSION_TARGET');
  assert.equal(sessions.inspect(sid, expect).ok, true, 'inspect does not consume');
  assert.equal(sessions.consume(sid, expect).action, 'backup.restore');
  refuse({}, 'SESSION_USED');
  assert.throws(() => sessions.consume('nope', expect), (error) => error.code === 'SESSION_MISSING');
  assert.throws(() => sessions.create({ action: 'x' }), TypeError);
});

test('an expired confirmation says so, and only its owner can cancel it', () => {
  const sid = sessions.create({ guildId: GUILD, userId: USER, action: 'panic' });
  assert.equal(sessions.cancel(sid, OTHER), false);
  db().prepare('UPDATE interaction_sessions SET expires_at = ? WHERE id = ?').run(Date.now() - 1, sid);
  assert.equal(sessions.inspect(sid, { userId: USER }).reason, 'expired');
  const live = sessions.create({ guildId: GUILD, userId: USER, action: 'panic' });
  assert.equal(sessions.cancel(live, USER), true);
  assert.equal(sessions.inspect(live).reason, 'used');
});

/* ---------------------------------------------------- manifests & routing */

test('module manifests validate names, routes and handlers', () => {
  assert.throws(() => defineModule('Bad Name'), TypeError);
  const mod = defineModule('probe-module');
  assert.throws(() => mod.button('bad domain', 'x', () => {}), TypeError);
  assert.throws(() => mod.button('probe', 'x'), TypeError);
  mod.button('probe', 'open', () => {}, { policy: 'staff' }).job('probe.tick', () => {}).on('messageCreate', () => {});
  assert.ok(isManifest(mod.manifest));
  assert.deepEqual(summarize(mod.manifest).routes, ['button:e3:probe:open']);
  assert.equal(mod.manifest.routes[0].policy, 'staff');
});

test('custom IDs are namespaced and parsed strictly', () => {
  assert.equal(interactions.cid('ctrl', 'go', 'abc', null, undefined, 'overview'), 'e3:ctrl:go:abc:overview');
  assert.deepEqual(interactions.parse('e3:ctrl:go:abc'), { domain: 'ctrl', action: 'go', args: ['abc'] });
  assert.equal(interactions.parse('ticket_open'), null, '5.x IDs are not routed');
  assert.equal(interactions.parse('e3:only'), null);
});

function buttonInteraction(customId, member) {
  return {
    customId,
    guild: { id: GUILD, ownerId: id(9150) },
    guildId: GUILD,
    member,
    user: { id: member.id },
    isChatInputCommand: () => false,
    isAutocomplete: () => false,
    isButton: () => true,
    isAnySelectMenu: () => false,
    isModalSubmit: () => false,
  };
}

test('a route policy is checked against the member before the handler runs; IDs never grant access', async () => {
  let ran = 0;
  interactions.register({ kind: 'button', domain: 'probe', action: 'admin-only', run: () => { ran += 1; }, policy: 'admin', module: 'test' });
  assert.throws(() => interactions.register({ kind: 'button', domain: 'probe', action: 'admin-only', run: () => {}, module: 'other' }), /Duplicate interaction route/);

  const nobody = { id: USER, roles: { cache: new Map() } };
  await assert.rejects(interactions.dispatch(buttonInteraction('e3:probe:admin-only:owner:admin:bypass', nobody)), AuthorizationError);
  assert.equal(ran, 0, 'arguments in the custom ID did not authorize anything');

  settings.set(GUILD, 'admin.roles', [id(9160)]);
  const admin = { id: OTHER, roles: { cache: new Map([[id(9160), { id: id(9160) }]]) } };
  await interactions.dispatch(buttonInteraction('e3:probe:admin-only', admin));
  assert.equal(ran, 1);

  await assert.rejects(interactions.dispatch(buttonInteraction('e3:probe:missing', admin)), /older panel/);
  assert.equal(await interactions.dispatch(buttonInteraction('legacy_button', admin)), undefined, 'foreign IDs are ignored quietly');
});

/* ------------------------------------------------------------- event hub */

test('event subscribers run by priority, failures are isolated and STOP ends propagation', async () => {
  const hub = new EventHub();
  const order = [];
  hub.subscribe({ event: 'messageCreate', label: 'xp', priority: 0, handler: () => order.push('xp') });
  hub.subscribe({ event: 'messageCreate', label: 'broken', priority: 5, handler: () => { order.push('broken'); throw new Error('boom'); } });
  hub.subscribe({ event: 'messageCreate', label: 'automod', priority: 10, handler: (message) => { order.push('automod'); return message.spam ? STOP : undefined; } });
  assert.throws(() => hub.subscribe({ event: 'messageCreate', label: 'xp', handler: () => {} }), /Duplicate/);

  await hub.dispatch('messageCreate', [{ spam: false, guild: { id: GUILD } }]);
  assert.deepEqual(order, ['automod', 'broken', 'xp'], 'a failing subscriber did not stop the next one');
  order.length = 0;
  await hub.dispatch('messageCreate', [{ spam: true }]);
  assert.deepEqual(order, ['automod']);
  const broken = hub.report().find((entry) => entry.label === 'broken');
  assert.equal(broken.failures, 1);
  assert.equal(broken.lastError, 'boom');
});

/* ------------------------------------------------------------- scheduler */

test('jobs run once, retry with backoff, give up after the limit, and never loop without a handler', async () => {
  const seen = [];
  jobs.register('probe.ok', (payload) => { seen.push(payload.n); });
  let failures = 0;
  jobs.register('probe.fail', () => { failures += 1; throw new Error('temporary'); });
  assert.throws(() => jobs.register('probe.ok', () => {}), /Duplicate job handler/);
  assert.throws(() => jobs.schedule('probe.ok', 0), TypeError);
  assert.throws(() => jobs.schedule('probe.ok', Date.now(), { n: 1n }), /JSON-serializable/);

  const ok = jobs.schedule('probe.ok', Date.now() - 1, { n: 1 });
  const bad = jobs.schedule('probe.fail', Date.now() - 1);
  const orphan = jobs.schedule('probe.removed-in-6', Date.now() - 1);
  await jobs.tick({});
  await jobs.tick({});
  assert.deepEqual(seen, [1], 'a finished job does not run again');
  const row = (jobId) => db().prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  assert.equal(row(ok).status, 'done');
  assert.equal(row(bad).status, 'pending');
  assert.equal(row(bad).attempts, 1);
  assert.ok(row(bad).run_at > Date.now(), 'retried later, not immediately');
  assert.equal(row(orphan).status, 'failed');
  assert.match(row(orphan).last_error, /No handler is registered/);

  for (let attempt = 2; attempt <= jobs.MAX_ATTEMPTS; attempt += 1) {
    db().prepare('UPDATE jobs SET run_at = ? WHERE id = ?').run(Date.now() - 1, bad);
    await jobs.tick({});
  }
  assert.equal(row(bad).status, 'failed');
  assert.equal(failures, jobs.MAX_ATTEMPTS);
});

test('startup recovery resets every job a crash left running; later sweeps only stale ones', () => {
  jobs.register('probe.recover', () => {});
  const fresh = jobs.schedule('probe.recover', Date.now());
  const old = jobs.schedule('probe.recover', Date.now());
  assert.ok(jobs.claim(fresh) && jobs.claim(old));
  db().prepare('UPDATE jobs SET locked_at = ? WHERE id = ?').run(Date.now() - 10 * 60_000, old);
  assert.equal(jobs.recover(), 1, 'a routine sweep leaves a job that may still be running');
  assert.equal(jobs.recover({ all: true }), 1, 'at startup nothing can be running, so it is reset');
  assert.equal(db().prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status = 'running'`).get().n, 0);
});

test('ensure keeps exactly one pending recurring job; cancel matches on payload', () => {
  const first = jobs.ensure('probe.daily', Date.now() + 1000);
  assert.equal(jobs.ensure('probe.daily', Date.now() + 2000), first);
  jobs.schedule('probe.remind', Date.now() + 1000, { userId: USER });
  jobs.schedule('probe.remind', Date.now() + 1000, { userId: OTHER });
  assert.equal(jobs.cancel('probe.remind', { userId: USER }), 1);
  assert.deepEqual(jobs.stats().unhandled.sort(), ['probe.daily', 'probe.remind']);
});

/* ---------------------------------------------------------- presentation */

test('embed replies become Components V2 where allowed; edits never carry the ephemeral flag', () => {
  const embed = { title: 'Saved', description: 'Your change was saved.', color: 0x5fb08a };
  const converted = presentation.prepare({ embeds: [embed], ephemeral: true }, { target: 'new' });
  assert.ok(converted.flags & ui.FLAGS.IS_COMPONENTS_V2);
  assert.ok(converted.flags & ui.FLAGS.EPHEMERAL);
  assert.equal(converted.embeds, undefined);
  assert.match(JSON.stringify(converted.components.map(ui.json)), /Your change was saved/);

  const withFiles = presentation.prepare({ embeds: [embed], files: [{ name: 'transcript.html' }] }, { target: 'new' });
  assert.ok(withFiles.embeds, 'messages with files stay as embeds');

  const edit = presentation.prepare({ components: [ui.container([ui.textDisplay('Updated')])], ephemeral: true }, { target: 'v2', editing: true });
  assert.equal(edit.flags & ui.FLAGS.EPHEMERAL, 0);
  assert.ok(edit.flags & ui.FLAGS.IS_COMPONENTS_V2);
});

test('payload validation catches Discord limits before sending', () => {
  assert.throws(() => ui.container(Array.from({ length: 11 }, (_, i) => ui.textDisplay(`line ${i}`))), RangeError, 'the builder refuses at once');
  // Hand-built payloads (and anything assembled outside the builders) are checked before sending.
  const tooMany = { components: [{ type: 17, components: Array.from({ length: 11 }, (_, i) => ({ type: 10, content: `line ${i}` })) }] };
  assert.match(ui.validate(tooMany).join(' '), /container with 11 children/);
  assert.throws(() => ui.textDisplay('x'.repeat(4001)), RangeError);
  // Each block within its own limit, but the message as a whole over 4,000 characters.
  const tooLong = { components: [ui.container([ui.textDisplay('x'.repeat(2001)), ui.textDisplay('y'.repeat(2001))])] };
  assert.match(ui.validate(tooLong).join(' '), /4002 characters/);
  assert.throws(() => ui.actionRow(ui.select('e3:a:b', 'Pick', [{ label: 'A', value: 'a' }]), ui.button('e3:a:c', 'Go')), TypeError);
  const shared = { components: [{ type: 1, components: [{ type: 3, custom_id: 'e3:a:b', options: [{ label: 'A', value: 'a' }] }, { type: 2, style: 2, custom_id: 'e3:a:c', label: 'Go' }] }] };
  assert.match(ui.validate(shared).join(' '), /select menu shares an action row/);
  assert.throws(() => ui.assertValid(tooMany), (error) => error.code === 'RENDER_LIMIT');
});

/* --------------------------------------------------------------- privacy */

test('the privacy validator names every reason and accepts legitimate readers', () => {
  const server = fakeServer({ guildId: GUILD });
  const staff = server.addRole({ name: 'Staff' });
  const member = server.addRole({ name: 'Member' });
  const random = server.addRole({ name: 'Inner Circle' });
  const own = server.addRole({ name: 'EREBUS', botRole: true });
  const adminRole = server.addRole({ name: 'Server Admin', administrator: true });
  settings.set(GUILD, 'staff.roles', [staff.id]);
  settings.set(GUILD, 'roles.member', member.id);
  const outsider = server.addMember({ roleIds: [random.id] });

  const good = server.addChannel({ visibleTo: [staff.id, own.id], memberAllows: [server.ownerId] });
  const result = privacy.validate(server.guild, good, { purpose: 'staff' });
  assert.equal(result.ok, true, JSON.stringify(result.reasons));
  assert.match(result.notes.join(' '), /Server Admin/, 'Administrator roles are a note, not a failure');
  assert.ok(adminRole);

  const codes = (channel, options) => privacy.validate(server.guild, channel, options).reasons.map((reason) => reason.code).sort();
  assert.deepEqual(codes(server.addChannel({ visibleTo: [GUILD, staff.id] })), ['EVERYONE_CAN_VIEW']);
  assert.deepEqual(codes(server.addChannel({ visibleTo: [member.id, staff.id] })), ['MEMBER_ROLE_CAN_VIEW']);
  assert.deepEqual(codes(server.addChannel({ visibleTo: [random.id, staff.id] })), ['UNAUTHORIZED_ROLE_CAN_VIEW']);
  assert.deepEqual(codes(server.addChannel({ visibleTo: [staff.id], memberAllows: [outsider.id] })), ['UNAUTHORIZED_MEMBER_CAN_VIEW']);
  assert.deepEqual(codes(server.addChannel({ visibleTo: [] })), ['NO_READER_CAN_VIEW']);
  const archivist = server.addRole({ name: 'Archive' });
  settings.set(GUILD, 'ticket.archiveRoles', [archivist.id]);
  assert.deepEqual(codes(server.addChannel({ visibleTo: [archivist.id], botPermissions: ['ViewChannel', 'SendMessages', 'EmbedLinks'] }), { purpose: 'archive' }), ['BOT_CANNOT_ATTACH']);
  assert.deepEqual(codes(server.addChannel({ visibleTo: [archivist.id, staff.id] }), { purpose: 'archive' }), ['UNAUTHORIZED_ROLE_CAN_VIEW'], 'Staff are not archive readers');
  settings.set(GUILD, 'ticket.archiveMembers', [outsider.id]);
  const explicitlyAllowedMember = server.addChannel({
    visibleTo: [archivist.id], memberAllows: [outsider.id],
    botPermissions: ['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles'],
  });
  assert.deepEqual(codes(explicitlyAllowedMember, { purpose: 'archive' }), [], 'a specifically approved existing member is a valid archive reader');
  assert.equal(require('../src/security/authz').canReadTicketArchive(outsider, server.guild), true);
  assert.deepEqual(codes(null), ['CHANNEL_MISSING']);
  assert.ok(codes(server.addChannel({ type: 2, visibleTo: [staff.id] })).includes('WRONG_CHANNEL_TYPE'));
  const detail = privacy.describe(privacy.validate(server.guild, server.addChannel({ visibleTo: [random.id, staff.id] })));
  assert.match(detail.join(' '), /@Inner Circle/);
});

/* -------------------------------------------------------- control center */

test('control center controls are bound to the person, server and session that opened them', () => {
  const control = require('../src/systems/control');
  const sid = sessions.create({ guildId: GUILD, userId: USER, action: 'control', ttlMs: control.SESSION_TTL });
  const as = (userId, guildId = GUILD) => ({ user: { id: userId }, guildId });
  assert.equal(control.guardSession(as(USER), sid).id, sid);
  assert.throws(() => control.guardSession(as(OTHER), sid), /belongs to someone else/);
  assert.throws(() => control.guardSession(as(USER, id(9198)), sid), /another server/);
  const other = sessions.create({ guildId: GUILD, userId: USER, action: 'backup.restore' });
  assert.throws(() => control.guardSession(as(USER), other), /no longer valid/);
  db().prepare('UPDATE interaction_sessions SET expires_at = ? WHERE id = ?').run(Date.now() - 1, sid);
  assert.throws(() => control.guardSession(as(USER), sid), /expired.*Run \/control/);

  assert.equal(control.canEditTier({ tier: 'admin' }, 'manager'), true);
  assert.equal(control.canEditTier({ tier: 'admin' }, 'admin'), false);
  assert.equal(control.canEditTier({ tier: 'manager' }, 'moderator'), false);
  assert.equal(control.canEditTier({ tier: 'admin', serverOwner: true }, 'owner'), true);
});

test('the gateway client bounds its message cache for a small host', async () => {
  const { MessageManager, Message } = require('discord.js');
  const kernel = require('../src/app/kernel');
  const client = kernel.createClient();
  try {
    const cache = client.options.makeCache(MessageManager, Message, MessageManager);
    assert.equal(cache.maxSize, kernel.CACHE_LIMITS.messagesPerChannel);
    assert.equal(kernel.CACHE_LIMITS.messagesPerChannel, 100);
    assert.deepEqual(client.options.sweepers.messages, { interval: 3600, lifetime: 21600 });
    assert.ok(client.options.sweepers.threads, 'discord.js keeps sweeping archived threads');
  } finally {
    await client.destroy();
  }
});
