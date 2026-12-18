'use strict';

/**
 * 6.0 authorization model: tiers from identity or explicit role IDs only,
 * Moderator and Staff Manager as parallel lanes, the one-time 5.x name
 * conversion, archive readers and ticket queue routing.
 *
 * All IDs are synthetic (10^17 + n). A bot owner is configured through
 * DISCORD_OWNER_IDS before config loads; node --test runs each file in its
 * own process, so this does not leak into other files.
 */
const id = (n) => String(10n ** 17n + BigInt(n));
const BOT_OWNER = id(9001);
process.env.DISCORD_OWNER_IDS = BOT_OWNER;

const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, close, migrate } = require('../src/db/connection');
const settings = require('../src/core/settings');
const authz = require('../src/security/authz');
const { AuthorizationError } = require('../src/core/errors');

const GUILD = id(1);
const OTHER_GUILD = id(2);
const SERVER_OWNER = id(3);
const ROLES = {
  owner: id(11), admin: id(12), manager: id(13), moderator: id(14), staff: id(15), member: id(16), archive: id(17), helper: id(18),
};

let nextUser = 100;
function member(roleKeys = [], { userId, guildId = GUILD, administrator = false } = {}) {
  const uid = userId || id((nextUser += 1));
  return {
    id: uid,
    user: { id: uid },
    guild: { id: guildId },
    roles: { cache: new Map(roleKeys.map((key) => [ROLES[key] || key, { id: ROLES[key] || key }])) },
    permissions: { bitfield: administrator ? 8n : 0n },
  };
}
const guild = (guildId = GUILD) => ({ id: guildId, ownerId: SERVER_OWNER });

test.beforeEach(() => {
  connect(':memory:');
  migrate({ backup: false });
  settings.set(GUILD, 'owner.roles', [ROLES.owner]);
  settings.set(GUILD, 'admin.roles', [ROLES.admin]);
  settings.set(GUILD, 'manager.roles', [ROLES.manager]);
  settings.set(GUILD, 'moderator.roles', [ROLES.moderator]);
  settings.set(GUILD, 'staff.roles', [ROLES.staff]);
  settings.set(GUILD, 'roles.member', ROLES.member);
});
test.afterEach(() => close());

test('lane rules: Staff Manager and Moderator are parallel above Staff, Administrator holds both', () => {
  const s = authz.satisfies;
  assert.equal(s('manager', 'moderator'), false, 'a Staff Manager does not inherit moderation');
  assert.equal(s('moderator', 'manager'), false, 'a Moderator does not inherit management');
  assert.equal(s('manager', 'staff'), true);
  assert.equal(s('moderator', 'staff'), true);
  assert.equal(s('staff', 'moderator'), false);
  for (const lane of ['moderator', 'manager']) {
    assert.equal(s('admin', lane), true);
    assert.equal(s('owner', lane), true);
  }
  assert.equal(s('member', 'staff'), false);
  assert.equal(s('owner', 'owner'), true);
});

test('outranks decides who may assign a tier: never your own, never across lanes', () => {
  assert.equal(authz.outranks('owner', 'admin'), true);
  assert.equal(authz.outranks('admin', 'manager'), true);
  assert.equal(authz.outranks('admin', 'moderator'), true);
  assert.equal(authz.outranks('manager', 'moderator'), false);
  assert.equal(authz.outranks('moderator', 'manager'), false);
  assert.equal(authz.outranks('manager', 'staff'), true);
  for (const tier of authz.TIER_NAMES) assert.equal(authz.outranks(tier, tier), false, `${tier} cannot assign its own tier`);
});

test('senior covers either lane and above; holding both lanes keeps both', () => {
  for (const tier of ['moderator', 'manager', 'admin', 'owner']) assert.equal(authz.isSenior(tier), true, tier);
  for (const tier of ['member', 'staff']) assert.equal(authz.isSenior(tier), false, tier);
  assert.equal(authz.meets({ tier: 'manager', also: ['moderator'] }, 'moderator'), true);
  assert.equal(authz.meets({ tier: 'manager' }, 'moderator'), false);

  const both = authz.resolve(member(['manager', 'moderator']), guild());
  assert.equal(both.tier, 'manager');
  assert.deepEqual(both.also, ['moderator']);
  assert.equal(both.label, 'Staff Manager and Moderator');
  const caps = authz.profile(member(['manager', 'moderator']), guild());
  assert.equal(caps.moderator, true);
  assert.equal(caps.manager, true);
  assert.equal(caps.admin, false);
});

test('tiers come from saved role IDs; Discord Administrator and role names grant nothing', () => {
  assert.equal(authz.resolve(member(['admin']), guild()).tier, 'admin');
  assert.equal(authz.resolve(member(['staff']), guild()).tier, 'staff');
  const discordAdmin = authz.resolve(member([], { administrator: true }), guild());
  assert.equal(discordAdmin.tier, 'member');
  assert.equal(discordAdmin.discordAdministrator, true, 'reported, but not a grant');
  assert.equal(authz.resolve(member(['helper']), guild()).tier, 'member', 'an unmapped role grants nothing');
  // The highest mapped role wins.
  assert.equal(authz.resolve(member(['staff', 'admin']), guild()).tier, 'admin');
});

test('the automatic Member role can never carry a staff tier, even if it is saved as one', () => {
  settings.set(GUILD, 'staff.roles', [ROLES.staff, ROLES.member]);
  settings.set(GUILD, 'admin.roles', [ROLES.admin, ROLES.member, GUILD]);
  assert.equal(authz.resolve(member(['member']), guild()).tier, 'member');
  assert.deepEqual(authz.roleIds(GUILD, 'admin'), [ROLES.admin], '@everyone and the Member role are filtered out');
});

test('bot owners are global; a server owner is an owner of their own server only', () => {
  const inGuild = authz.resolve(member([], { userId: BOT_OWNER }), guild());
  assert.equal(inGuild.tier, 'owner');
  assert.equal(inGuild.source, 'bot-owner');
  assert.equal(inGuild.botOwner, true);
  assert.equal(authz.resolve(member([], { userId: BOT_OWNER, guildId: OTHER_GUILD }), { id: OTHER_GUILD, ownerId: id(4) }).tier, 'owner');

  const own = authz.resolve(member([], { userId: SERVER_OWNER }), guild());
  assert.equal(own.tier, 'owner');
  assert.equal(own.source, 'server-owner');
  const elsewhere = authz.resolve(member([], { userId: SERVER_OWNER, guildId: OTHER_GUILD }), { id: OTHER_GUILD, ownerId: id(4) });
  assert.equal(elsewhere.tier, 'member', 'owning one server grants nothing in another');
});

test('principal-owner actions refuse owner-role holders and accept the server owner', () => {
  assert.throws(() => authz.requirePrincipalOwner(member(['owner']), guild()), AuthorizationError);
  assert.equal(authz.requirePrincipalOwner(member([], { userId: SERVER_OWNER }), guild()).serverOwner, true);
});

test('denials name the lane a Staff Manager is missing', () => {
  assert.throws(() => authz.requireTier(member(['manager']), guild(), 'moderator'), (error) => {
    assert.ok(error instanceof AuthorizationError);
    assert.match(error.message, /does not include moderation tools/);
    return true;
  });
  assert.throws(() => authz.authorizePolicy(member(['staff']), guild(), 'senior', '/announce send'), /Moderator or Staff Manager tier/);
  assert.equal(authz.authorizePolicy(member(['moderator']), guild(), 'senior'), true);
  assert.equal(authz.authorizePolicy(member(['manager']), guild(), 'senior'), true);
});

test('archive access is separate: owners, Administrators and archive roles only', () => {
  settings.set(GUILD, 'ticket.archiveRoles', [ROLES.archive]);
  assert.equal(authz.canReadTicketArchive(member(['owner']), guild()), true);
  assert.equal(authz.canReadTicketArchive(member(['admin']), guild()), true);
  assert.equal(authz.canReadTicketArchive(member(['archive']), guild()), true);
  assert.equal(authz.canReadTicketArchive(member(['manager']), guild()), false);
  assert.equal(authz.canReadTicketArchive(member([], { administrator: true }), guild()), false);
  assert.throws(() => authz.authorizePolicy(member(['manager']), guild(), 'archive'), AuthorizationError);
  assert.equal(authz.authorizePolicy(member(['archive']), guild(), 'archive'), true);
});

test('ticket queues route like 5.x: support queues to Staff, report queues to Moderators', () => {
  const support = { guild_id: GUILD, category: 'support' };
  const report = { guild_id: GUILD, category: 'report' };
  const resolveAs = (roles, ticket) => authz.canResolveTicket(member(roles), guild(), ticket);

  assert.equal(resolveAs(['admin'], report), true);
  assert.equal(resolveAs([], support), false);
  assert.equal(resolveAs(['manager'], support), true);
  assert.equal(resolveAs(['manager'], report), true, 'Staff Managers handle every queue (5.x ticket management scope)');
  assert.equal(resolveAs(['moderator'], report), true);
  assert.equal(resolveAs(['moderator'], support), false, 'support queues belong to the Staff tier');
  assert.equal(resolveAs(['moderator', 'staff'], support), true);
  assert.equal(resolveAs(['staff'], support), true);
  assert.equal(resolveAs(['staff'], report), false);
  assert.equal(authz.canResolveTicket(member(['admin']), guild(), { guild_id: OTHER_GUILD, category: 'support' }), false, 'never across servers');

  settings.set(GUILD, 'ticket.approvalRoles.support', [ROLES.helper]);
  assert.equal(resolveAs(['staff'], support), false, 'configured approval roles replace the default routing');
  assert.equal(resolveAs(['staff', 'helper'], support), true);
});

test('assignRole moves a role between tiers and removes it with null', () => {
  authz.assignRole(GUILD, ROLES.helper, 'moderator');
  assert.ok(authz.roleIds(GUILD, 'moderator').includes(ROLES.helper));
  authz.assignRole(GUILD, ROLES.helper, 'manager');
  assert.ok(!authz.roleIds(GUILD, 'moderator').includes(ROLES.helper));
  assert.ok(authz.roleIds(GUILD, 'manager').includes(ROLES.helper));
  authz.assignRole(GUILD, ROLES.helper, null);
  for (const tier of Object.keys(authz.ROLE_KEYS)) assert.ok(!authz.roleIds(GUILD, tier).includes(ROLES.helper), tier);
});

test('the 5.x conversion runs once, keeps Discord Administrator roles, skips excluded, managed and Member roles, and is recorded', () => {
  const LEGACY = id(500);
  const roles = [
    { id: id(501), name: 'Support Team' },
    { id: id(502), name: 'Moderator' },
    { id: id(503), name: 'Staff Manager' },
    { id: id(504), name: 'Owner' },
    { id: id(505), name: 'Moderation Bot', managed: true, permissions: { bitfield: 8n } },
    { id: id(506), name: 'Staff' },
    { id: id(507), name: 'Mods' },
    { id: id(508), name: 'Trial Support' },
    { id: id(509), name: 'Community' },
    { id: id(511), name: 'Founders', permissions: { bitfield: 8n } },
  ];
  settings.set(LEGACY, 'roles.member', id(507));
  settings.set(LEGACY, 'staff.roles.excluded', [id(506)]);
  const legacyGuild = { id: LEGACY, ownerId: SERVER_OWNER, roles: { cache: new Map(roles.map((role) => [role.id, role])) } };

  const records = [];
  const summary = authz.migrateLegacyRoles(legacyGuild, { record: (entry) => records.push(entry) });
  assert.deepEqual(summary.added.staff, [id(501)]);
  assert.deepEqual(summary.added.moderator, [id(502)]);
  assert.deepEqual(summary.added.manager, [id(503)]);
  assert.deepEqual(summary.added.owner, [id(504)]);
  assert.deepEqual(summary.added.admin, [id(511)], '5.4.1 gave Discord Administrators its admin level; their role keeps it');
  assert.equal(records.length, 1, 'the conversion is reported for the audit log');
  const mapped = Object.values(authz.mapping(LEGACY)).flat();
  for (const skipped of [id(505), id(506), id(507), id(508), id(509)]) assert.ok(!mapped.includes(skipped), `${skipped} must not be mapped`);

  assert.equal(authz.migrateLegacyRoles(legacyGuild), null, 'a second run changes nothing');
  // After conversion, a rename grants nothing: a new role called "Moderator" is not a Moderator.
  legacyGuild.roles.cache.set(id(510), { id: id(510), name: 'Moderator' });
  assert.equal(authz.migrateLegacyRoles(legacyGuild), null);
  assert.equal(authz.resolve(member([id(510)], { guildId: LEGACY }), { id: LEGACY, ownerId: SERVER_OWNER }).tier, 'member');
  assert.equal(authz.resolve(member([id(511)], { guildId: LEGACY }), { id: LEGACY, ownerId: SERVER_OWNER }).tier, 'admin');
  // Granting Administrator to another role after the conversion grants nothing.
  legacyGuild.roles.cache.set(id(512), { id: id(512), name: 'New Admins', permissions: { bitfield: 8n } });
  assert.equal(authz.resolve(member([id(512)], { guildId: LEGACY, administrator: true }), { id: LEGACY, ownerId: SERVER_OWNER }).tier, 'member');
});
