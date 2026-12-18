'use strict';

/**
 * Command access after a 5.x upgrade.
 *
 * 5.x granted command scopes from role *names* (Support, Moderator, Staff
 * Manager). 6.0 grants tiers from role IDs only, and converts the 5.x names
 * once at startup (authz.migrateLegacyRoles). These tests build a 5.x-style
 * server, run that conversion, and check every scope the 5.x tests pinned
 * still holds through the 6.0 policy matrix — including the parallel lanes:
 * a Staff Manager cannot moderate and a Moderator cannot manage products.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { PermissionsBitField, PermissionFlagsBits } = require('discord.js');
const { connect, close, migrate } = require('../src/db/connection');
const authz = require('../src/security/authz');
const access = require('../src/services/commandAccess');
const { AuthorizationError } = require('../src/core/errors');

const GUILD = String(10n ** 17n + 501n);
const SERVER_OWNER = String(10n ** 17n + 502n);
const ROLE = {
  support: { id: String(10n ** 17n + 511n), name: 'Erebus | Support' },
  moderator: { id: String(10n ** 17n + 512n), name: 'Erebus | Moderator' },
  manager: { id: String(10n ** 17n + 513n), name: 'Erebus | Staff Manager' },
  innerCircle: { id: String(10n ** 17n + 514n), name: 'Inner Circle' },
  administrator: { id: String(10n ** 17n + 515n), name: 'Erebus | Administrator' },
  owner: { id: String(10n ** 17n + 516n), name: 'Erebus | Owner' },
};

let guild;
let nextMember = 600n;

test.beforeEach(() => {
  connect(':memory:');
  migrate({ backup: false });
  guild = { id: GUILD, ownerId: SERVER_OWNER, roles: { cache: new Map(Object.values(ROLE).map((role) => [role.id, role])) } };
  authz.migrateLegacyRoles(guild);
});
test.afterEach(() => close());

function interaction(roleKey, commandName, subcommand, { administrator = false, userId = null } = {}) {
  const id = userId || String(10n ** 17n + (nextMember += 1n));
  const roles = new Map(roleKey ? [[ROLE[roleKey].id, ROLE[roleKey]]] : []);
  const member = {
    id, user: { id }, guild, roles: { cache: roles },
    permissions: new PermissionsBitField(administrator ? PermissionFlagsBits.Administrator : 0n),
  };
  return {
    guild, member, user: member.user, commandName,
    options: { getSubcommand: () => subcommand || null, getSubcommandGroup: () => null },
  };
}

const allowed = (...args) => access.authorizeCommand(interaction(...args));
const denied = (...args) => assert.throws(() => access.authorizeCommand(interaction(...args)), AuthorizationError);

test('the startup conversion maps each 5.x staff role name to its 6.0 tier once', () => {
  const map = authz.mapping(GUILD);
  assert.deepEqual(map.staff, [ROLE.support.id]);
  assert.deepEqual(map.moderator, [ROLE.moderator.id]);
  assert.deepEqual(map.manager, [ROLE.manager.id]);
  assert.deepEqual(map.owner, [ROLE.owner.id]);
  assert.deepEqual(map.admin, []);
  assert.equal(authz.migrateLegacyRoles(guild), null, 'a second run changes nothing');
});

test('Support can handle ticket operations and support replies but not moderation or purchase controls', () => {
  assert.equal(allowed('support', 'ticket', 'close'), true);
  assert.equal(allowed('support', 'support', 'reply'), true);
  denied('support', 'moderation', 'timeout');
  denied('support', 'purchase', 'refund');
});

test('Staff Manager can review pending applications and ticket queues but cannot configure applications, access archives or moderate', () => {
  assert.equal(allowed('manager', 'application', 'pending'), true);
  denied('manager', 'application', 'set-role');
  assert.equal(allowed('manager', 'ticket', 'status'), true);
  denied('manager', 'ticket', 'transcripts');
  denied('manager', 'moderation', 'ban');
});

test('Moderator has moderation and review tools; Inner Circle has no staff slash commands', () => {
  assert.equal(allowed('moderator', 'moderation', 'timeout'), true);
  assert.equal(allowed('moderator', 'suggestion', 'review'), true);
  denied('innerCircle', 'ticket', 'close');
});

test('purchase operations are scoped: Support handles orders, Staff Managers manage products, settings stay owner-only', () => {
  assert.equal(allowed('support', 'purchase', 'orders'), true);
  assert.equal(allowed('manager', 'purchase', 'product-edit'), true);
  denied('moderator', 'purchase', 'product-edit');
  denied('manager', 'purchase', 'payment-configure');
  denied('support', 'purchase', 'product-add');
});

test('Discord Administrator alone grants nothing; owner roles and the server owner have owner access', () => {
  denied('administrator', 'moderation', 'ban', { administrator: true });
  denied(null, 'ticket', 'close', { administrator: true });
  assert.equal(allowed('support', 'ticket', 'close', { administrator: true }), true);
  assert.equal(allowed('owner', 'moderation', 'ban'), true, 'the converted EREBUS Owner role is the Owner tier');
  assert.equal(allowed(null, 'moderation', 'ban', { userId: SERVER_OWNER }), true);
  assert.equal(allowed(null, 'purchase', 'payment-configure', { userId: SERVER_OWNER }), true);
});

test('bulk nickname management is restricted to the Staff Manager lane and above', () => {
  assert.equal(allowed('manager', 'rename', 'all'), true);
  assert.equal(allowed('manager', 'rename', 'status'), true);
  denied('support', 'rename', 'all');
  denied('moderator', 'rename', 'all');
});

test('configured Support, Moderator and Staff Manager roles can send ticket closure requests', () => {
  assert.equal(allowed('support', 'request', 'close'), true);
  assert.equal(allowed('moderator', 'request', 'close'), true);
  assert.equal(allowed('manager', 'request', 'close'), true);
  denied('innerCircle', 'request', 'close');
  denied('administrator', 'request', 'close', { administrator: true });
});

test('a member holding both lanes keeps both scopes', () => {
  const both = interaction('manager', 'moderation', 'ban');
  both.member.roles.cache.set(ROLE.moderator.id, ROLE.moderator);
  assert.equal(access.authorizeCommand(both), true);
  both.commandName = 'rename';
  both.options.getSubcommand = () => 'all';
  assert.equal(access.authorizeCommand(both), true);
});

test('renaming a role grants nothing: access follows the role ID', () => {
  const renamed = { id: String(10n ** 17n + 520n), name: 'Erebus | Moderator (new)' };
  guild.roles.cache.set(renamed.id, renamed);
  const member = interaction(null, 'moderation', 'ban');
  member.member.roles.cache.set(renamed.id, renamed);
  assert.throws(() => access.authorizeCommand(member), AuthorizationError);
});
