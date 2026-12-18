'use strict';

/**
 * Moderation cases are recorded truthfully: an action Discord refused is a
 * failed case, never an applied one; every change keeps its before/after
 * trail; escalation fires once per threshold.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, close, migrate, db } = require('../src/db/connection');
const settings = require('../src/core/settings');
const moderation = require('../src/systems/moderation');
const { UserError, AuthorizationError } = require('../src/core/errors');
const { discordError } = require('./helpers/fakeDiscord');

const id = (n) => String(10n ** 17n + BigInt(n));
const GUILD = id(8001);
const OWNER = id(8002);
const BOT = id(8003);
const MOD = id(8004);
const OTHER_MOD = id(8005);
const ADMIN = id(8006);
const TARGET = id(8007);
const ROLE = { moderator: id(8100), admin: id(8101), exempt: id(8102) };

const guildRef = { id: GUILD, ownerId: OWNER };
const memberOf = (userId, roleIds = []) => ({ id: userId, user: { id: userId }, roles: { cache: new Map(roleIds.map((r) => [r, { id: r }])) } });

test.beforeEach(() => {
  connect(':memory:');
  migrate({ backup: false });
  settings.set(GUILD, 'moderator.roles', [ROLE.moderator]);
  settings.set(GUILD, 'admin.roles', [ROLE.admin]);
});
test.afterEach(() => close());

const base = (extra = {}) => ({ guildId: GUILD, kind: 'ban', userId: TARGET, moderatorId: MOD, reason: 'Raid', ...extra });

test('an action Discord accepts is opened pending, then applied with its reference', async () => {
  let seen = null;
  const caseNo = await moderation.withCase(base(), async (no) => {
    seen = no;
    assert.equal(moderation.getCase(GUILD, no).status, 'pending', 'the case exists before Discord is called');
    return 'discord-ref';
  });
  assert.equal(seen, caseNo);
  const row = moderation.getCase(GUILD, caseNo);
  assert.equal(row.status, 'applied');
  assert.equal(row.active, 1);
  assert.equal(row.discord_ref, 'discord-ref');
  assert.deepEqual(moderation.caseHistory(GUILD, caseNo).map((e) => e.event_type), ['created', 'applied']);
});

test('an action Discord refuses is a failed case with the reason, and nothing shows as done', async () => {
  await assert.rejects(
    moderation.withCase(base(), async () => { throw discordError(50013, 'Missing Permissions', 403); }),
    (error) => {
      assert.ok(error instanceof UserError);
      assert.equal(error.code, 'MODERATION_FAILED');
      assert.match(error.message, /missing a permission/);
      assert.match(error.message, /Nothing was changed; case #1 records the failed attempt/);
      return true;
    },
  );
  const row = moderation.getCase(GUILD, 1);
  assert.equal(row.status, 'failed');
  assert.equal(row.active, 0);
  assert.match(row.error, /missing a permission/);
  assert.equal(db().prepare(`SELECT COUNT(*) AS n FROM cases WHERE status = 'applied'`).get().n, 0);
  assert.deepEqual(moderation.caseHistory(GUILD, 1).map((e) => e.event_type), ['created', 'failed']);
});

test('Discord error codes become plain reasons', () => {
  assert.match(moderation.describeFailure(discordError(10007)), /no longer in the server/);
  assert.match(moderation.describeFailure(discordError(10013)), /does not know that user/);
  assert.match(moderation.describeFailure(discordError(10026)), /not banned/);
  assert.equal(moderation.describeFailure(new Error('socket hang up')), 'socket hang up');
});

test('a case whose record could not be finalised is listed for review', () => {
  const caseNo = moderation.openCase(base({ status: 'pending' }));
  db().prepare('UPDATE cases SET created_at = ? WHERE case_no = ?').run(Date.now() - 10 * 60_000, caseNo);
  assert.deepEqual(moderation.stuckCases(GUILD).map((row) => row.case_no), [caseNo]);
});

test('voiding: your own case, or someone else\'s with the Administrator tier; never twice', () => {
  const own = moderation.recordCase(base({ kind: 'warn' }));
  const voided = moderation.voidCase(GUILD, own, { actorId: MOD, reason: 'Wrong member', member: memberOf(MOD, [ROLE.moderator]), guild: guildRef });
  assert.equal(voided.status, 'voided');
  assert.equal(moderation.activeWarnings(GUILD, TARGET), 0, 'a voided warning stops counting');
  assert.throws(() => moderation.voidCase(GUILD, own, { actorId: MOD, reason: 'again' }), /already voided/);

  const theirs = moderation.recordCase(base({ kind: 'warn' }));
  assert.throws(
    () => moderation.voidCase(GUILD, theirs, { actorId: OTHER_MOD, reason: 'No', member: memberOf(OTHER_MOD, [ROLE.moderator]), guild: guildRef }),
    AuthorizationError,
  );
  assert.equal(moderation.getCase(GUILD, theirs).status, 'applied', 'a refused void changes nothing');
  moderation.voidCase(GUILD, theirs, { actorId: ADMIN, reason: 'Duplicate', member: memberOf(ADMIN, [ROLE.admin]), guild: guildRef });
  assert.equal(moderation.getCase(GUILD, theirs).status, 'voided');

  const ban = moderation.recordCase(base({ kind: 'ban' }));
  const result = moderation.voidCase(GUILD, ban, { actorId: MOD, reason: 'Appeal accepted', member: memberOf(MOD, [ROLE.moderator]), guild: guildRef });
  assert.equal(result.stillInEffect, true, 'the reply can say the ban itself still needs /moderation unban');
  const events = moderation.caseHistory(GUILD, ban);
  assert.equal(events.at(-1).event_type, 'voided');
  assert.equal(JSON.parse(events.at(-1).before_json).status, 'applied');
});

test('reason edits keep the before and after values', () => {
  const caseNo = moderation.recordCase(base({ kind: 'warn', reason: 'spam' }));
  moderation.setReason(GUILD, caseNo, 'Spam in #general (3 links)', MOD);
  const event = moderation.caseHistory(GUILD, caseNo).find((e) => e.event_type === 'reason-edited');
  assert.equal(JSON.parse(event.before_json).reason, 'spam');
  assert.equal(JSON.parse(event.after_json).reason, 'Spam in #general (3 links)');
  assert.throws(() => moderation.setReason(GUILD, 999, 'x', MOD), /does not exist/);
});

test('history pages newest first and counts every case', () => {
  for (let i = 0; i < 15; i += 1) moderation.recordCase(base({ kind: 'warn', reason: `note ${i}` }));
  const first = moderation.history(GUILD, TARGET, 10, 0);
  const second = moderation.history(GUILD, TARGET, 10, 10);
  assert.equal(first.length, 10);
  assert.equal(second.length, 5);
  assert.equal(first[0].reason, 'note 14');
  assert.equal(second.at(-1).reason, 'note 0');
  assert.equal(moderation.historyCount(GUILD, TARGET), 15);
});

function escalationWorld({ timeoutFails = false } = {}) {
  const calls = [];
  const client = { user: { id: BOT } };
  const target = {
    id: TARGET,
    user: { id: TARGET, bot: false, send: async () => {} },
    roles: { highest: { position: 1 }, cache: new Map() },
    moderatable: true,
    kickable: true,
    bannable: true,
    async timeout(ms, reason) {
      if (timeoutFails) throw discordError(50013, 'Missing Permissions', 403);
      calls.push({ ms, reason });
    },
  };
  const guild = { id: GUILD, ownerId: OWNER, name: 'Test server', client, members: { me: { id: BOT, roles: { highest: { position: 50 } } } } };
  return { client, guild, target, calls };
}

test('escalation steps are validated and fire once per threshold', async () => {
  assert.throws(() => moderation.setEscalation(GUILD, 3, 'mute'), UserError);
  assert.throws(() => moderation.setEscalation(GUILD, 3, 'timeout', 0), /duration/);
  moderation.setEscalation(GUILD, 2, 'timeout', 3_600_000);
  const { client, guild, target, calls } = escalationWorld();

  moderation.recordCase(base({ kind: 'warn' }));
  assert.equal(await moderation.escalate(client, guild, target), null, 'one warning: no step');
  const second = moderation.recordCase(base({ kind: 'warn' }));
  const caseNo = await moderation.escalate(client, guild, target);
  assert.ok(caseNo);
  assert.equal(calls.length, 1);
  const row = moderation.getCase(GUILD, caseNo);
  assert.equal(row.kind, 'timeout');
  assert.equal(row.status, 'applied');
  assert.equal(row.moderator_id, BOT);
  assert.match(row.reason, /^\[escalation\] Reached 2 active warnings$/);

  assert.equal(await moderation.escalate(client, guild, target), null, 'the same threshold does not fire twice');
  moderation.voidCase(GUILD, second, { actorId: MOD, reason: 'test' });
  moderation.recordCase(base({ kind: 'warn' }));
  assert.equal(await moderation.escalate(client, guild, target), null, 'voiding and re-adding a warning cannot re-trigger it');
  assert.equal(calls.length, 1);
});

test('escalation skips exempt members, the owner and anyone EREBUS cannot act on', async () => {
  moderation.setEscalation(GUILD, 1, 'timeout', 60_000);
  moderation.recordCase(base({ kind: 'warn' }));
  const world = escalationWorld();
  settings.set(GUILD, 'moderation.escalation_exempt_roles', [ROLE.exempt]);
  world.target.roles.cache.set(ROLE.exempt, { id: ROLE.exempt });
  assert.equal(await moderation.escalate(world.client, world.guild, world.target), null);
  world.target.roles.cache.clear();

  world.target.roles.highest.position = 99;
  assert.equal(await moderation.systemAction({ client: world.client, guild: world.guild, target: world.target, kind: 'timeout', durationMs: 60_000, reason: 'x' }), null, 'above EREBUS');
  world.target.roles.highest.position = 1;
  const owner = { ...world.target, id: OWNER };
  assert.equal(await moderation.systemAction({ client: world.client, guild: world.guild, target: owner, kind: 'timeout', durationMs: 60_000, reason: 'x' }), null, 'never the owner');
  assert.equal(world.calls.length, 0);
});

test('an automatic action Discord refuses is recorded as failed, not applied', async () => {
  const world = escalationWorld({ timeoutFails: true });
  const result = await moderation.systemAction({ client: world.client, guild: world.guild, target: world.target, kind: 'timeout', durationMs: 60_000, reason: 'Spam burst', source: 'automod' });
  assert.equal(result, null);
  const [row] = moderation.recent(GUILD, 1);
  assert.equal(row.status, 'failed');
  assert.equal(row.active, 0);
  assert.match(row.reason, /^\[automod\] Spam burst$/);
});
