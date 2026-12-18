'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isAutomaticMemberRole, hasElevatedPermissions, filterStaffRoleIds, isRecognizedStaffRole, isRecognizedModeratorRole, isRecognizedOwnerRole, resolveAccessLevel } = require('../src/utils/rolePolicy');

const root = path.join(__dirname, '..');

test('automatic Member role is protected from staff role access', () => {
  assert.equal(isAutomaticMemberRole(String(10n ** 17n + 85_000n), String(10n ** 17n + 85_000n)), true);
  assert.equal(isAutomaticMemberRole(String(10n ** 17n + 87_000n), String(10n ** 17n + 85_000n)), false);
  assert.equal(isAutomaticMemberRole(String(10n ** 17n + 85_000n), null), false);
  assert.deepEqual(
    filterStaffRoleIds(['guild', 'member-role', 'staff-role', 'staff-role'], 'guild', 'member-role'),
    ['staff-role'],
  );
});

test('Member role cannot be a level reward or automation target', () => {
  const leveling = fs.readFileSync(path.join(root, 'src/systems/leveling.js'), 'utf8');
  const automation = fs.readFileSync(path.join(root, 'src/systems/automation.js'), 'utf8');
  assert.match(leveling, /isAutomaticMemberRole\(roleId, setting\(guildId, 'roles\.member'/);
  assert.match(leveling, /isAutomaticMemberRole\(reward\.role_id, memberRoleId\)/);
  assert.match(automation, /isAutomaticMemberRole\(action\.roleId, memberRoleId\)/);
  assert.match(automation, /function disableUnsafeRoleWorkflow/);
  assert.match(automation, /reserved for join assignment and cannot be changed by automation/);
});

test('legacy Member role panel is not offered as a channel destination or staff role', () => {
  const config = fs.readFileSync(path.join(root, 'src/commands/config.js'), 'utf8');
  const permissions = fs.readFileSync(path.join(root, 'src/services/permissions.js'), 'utf8');
  const control = fs.readFileSync(path.join(root, 'src/systems/control.js'), 'utf8');
  assert.doesNotMatch(config, /\['roles', 'Member information panel'\]/);
  assert.match(config, /automatic Member role is reserved.*cannot also be a staff role/);
  const authzSource = fs.readFileSync(path.join(root, 'src/security/authz.js'), 'utf8');
  assert.match(authzSource, /filterStaffRoleIds\(settings\.list\(guildId, key\), guildId, settings\.get\(guildId, 'roles\.member', null\)\)/);
  assert.match(permissions, /authz\.roleIds\(guildId, tier\)/);
  assert.match(config, /current\['staff\.roles'\] = staffRoles\(guildId, interaction\.guild\)/);
  assert.match(control, /is the automatic Member role/);
});


test('automation and level rewards cannot hand out staff or elevated roles', () => {
  assert.equal(hasElevatedPermissions({ permissions: { bitfield: 1n << 28n } }), true);
  assert.equal(hasElevatedPermissions({ permissions: { bitfield: 1n << 3n } }), true);
  assert.equal(hasElevatedPermissions({ permissions: { bitfield: 1n << 10n } }), false);
  const automation = fs.readFileSync(path.join(root, 'src/systems/automation.js'), 'utf8');
  const leveling = fs.readFileSync(path.join(root, 'src/systems/leveling.js'), 'utf8');
  assert.match(automation, /configuredStaffRoles\.has\(String\(action\.roleId\)\)/);
  assert.match(automation, /hasElevatedPermissions\(role\)/);
  assert.match(automation, /Disabled legacy workflow .* protected, elevated or missing role/);
  assert.match(leveling, /staffRoles\(guildId, guild\)\.includes\(String\(roleId\)\)/);
  assert.match(leveling, /hasElevatedPermissions\(role\)/);
});


test('standard Staff, Support and Moderator role names are recognised regardless of word order', () => {
  for (const name of ['Staff', 'Staff Team', 'Senior Staff', 'Support', 'Support Team', 'Support Staff', 'Community Support', 'Moderator', 'Moderators', 'Mod Team', 'Lead Moderator', 'Moderation Team', 'Server Helper']) {
    assert.equal(isRecognizedStaffRole({ id: name, name, managed: false }), true, `${name} should be recognised as staff`);
  }
  for (const name of ['Member', 'Verified', 'Customer', 'Booster', 'Ticket Ping', 'Junior Staff', 'Trial Moderator', 'Staff Applicant', 'Support Notifications', 'Bot Support']) {
    assert.equal(isRecognizedStaffRole({ id: name, name, managed: false }), false, `${name} must not be recognised as staff`);
  }
  assert.equal(isRecognizedModeratorRole({ name: 'Moderator Team', managed: false }), true);
  assert.equal(isRecognizedModeratorRole({ name: 'Support Team', managed: false }), false);
});


test('the EREBUS Owner role is recognized as the owner authorization level', () => {
  for (const name of ['Owner', 'EREBUS Owner', 'Server Owner']) {
    assert.equal(isRecognizedOwnerRole({ name, managed: false }), true);
  }
  for (const name of ['Co-Owner', 'Owner Team', 'Staff Owner']) {
    assert.equal(isRecognizedOwnerRole({ name, managed: false }), false);
  }
  const ownerRole = { id: 'owner-role', name: 'EREBUS | Owner', managed: false };
  const guild = { id: 'guild', ownerId: 'guild-owner', roles: { cache: new Map([[ownerRole.id, ownerRole]]) } };
  const member = { user: { id: 'configured-role-owner' }, roles: ['owner-role'], permissions: '0' };
  assert.equal(resolveAccessLevel(member, guild, { ownerIds: [], staffRoleIds: [] }), 4);
});

test('command access resolves Support, Staff and Moderator roles from raw interaction payloads', () => {
  const roles = [
    { id: 'support', name: 'Support Team', managed: false },
    { id: 'staff', name: 'Staff Team', managed: false },
    { id: 'moderator', name: 'Moderator Team', managed: false },
    { id: 'member', name: 'Member', managed: false },
  ];
  const byId = new Map(roles.map((role) => [role.id, role]));
  const guild = { id: 'guild', ownerId: 'owner', roles: { cache: { get: (id) => byId.get(String(id)), values: () => byId.values() } } };
  const context = { ownerIds: [], adminRoleIds: ['administrator'], staffRoleIds: ['support', 'staff', 'moderator'] };
  const member = (id, assigned) => ({ user: { id }, roles: assigned, permissions: '0' });

  assert.equal(resolveAccessLevel(member('support-user', ['support']), guild, context), 1);
  assert.equal(resolveAccessLevel(member('staff-user', ['staff']), guild, context), 1);
  assert.equal(resolveAccessLevel(member('mod-user', ['moderator']), guild, context), 2);
  assert.equal(resolveAccessLevel(member('member-user', ['member']), guild, context), 0);
  assert.equal(resolveAccessLevel(member('admin-role-user', ['administrator']), guild, context), 3);
  assert.equal(resolveAccessLevel({ ...member('discord-admin', []), permissions: String(1n << 3n) }, guild, context), 3);
  assert.equal(resolveAccessLevel(member('owner', []), guild, context), 4);
});

test('explicit staff-role exclusions are respected by access-level resolution', () => {
  const roles = [{ id: 'support', name: 'Support Team', managed: false }];
  const byId = new Map(roles.map((role) => [role.id, role]));
  const guild = { id: 'guild', roles: { cache: { get: (id) => byId.get(String(id)), values: () => byId.values() } } };
  assert.equal(resolveAccessLevel({ user: { id: 'user' }, roles: ['support'], permissions: '0' }, guild, { staffRoleIds: [] }), 0);
});
