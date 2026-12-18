'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const audit = require('../src/services/serverAudit');

function permissionSet(bits) {
  return {
    has(bit) {
      const value = BigInt(bit);
      return (bits & value) === value;
    },
  };
}

function collection(items) {
  return new Map(items.map((item) => [item.id, item]));
}

function makeGuild() {
  const everyone = { id: 'guild-1', name: '@everyone', managed: false, position: 0, permissions: permissionSet(0n) };
  const admin = {
    id: 'role-admin', name: 'Operators', managed: false, position: 20,
    permissions: permissionSet((1n << 3n) | (1n << 28n)),
  };
  const staff = { id: 'role-staff', name: 'Staff', managed: false, position: 10, permissions: permissionSet(0n) };
  const duplicate = { id: 'role-staff-2', name: 'Staff', managed: false, position: 4, permissions: permissionSet(0n) };
  const channels = [
    { id: 'channel-a', name: 'general', type: 0, isThread: () => false },
    { id: 'channel-b', name: 'general', type: 0, isThread: () => false },
    { id: 'category-a', name: 'tickets', type: 4, isThread: () => false },
  ];
  const botBits = (1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 16n) | (1n << 7n);
  return {
    id: 'guild-1',
    roles: { cache: collection([everyone, admin, staff, duplicate]) },
    channels: { cache: collection(channels) },
    members: { me: { permissions: permissionSet(botBits) } },
  };
}

test('server audit detects high-impact role permissions and duplicate names', () => {
  const result = audit.auditGuild(makeGuild());
  assert.equal(result.roles.total, 4);
  assert.equal(result.roles.dangerous.length, 1);
  assert.deepEqual(result.roles.dangerous[0].permissions, ['Administrator', 'Manage Roles']);
  assert.equal(result.roles.duplicates.length, 1);
  assert.equal(result.channels.duplicates.length, 1);
});

test('configuration audit reports invalid and missing bindings without mutating the guild', () => {
  const result = audit.auditGuild(makeGuild(), {
    config: { 'channels.clips': 'deleted-channel', 'staff.roles': ['deleted-role'] },
    enabled: {},
    panelKeys: ['clips', 'suggestions'],
  });
  assert.equal(result.invalidBindings.length, 1);
  assert.ok(result.recommendations.some((item) => item.message.includes('suggestions')));
  assert.ok(result.recommendations.some((item) => item.message.includes('staff role')));
  assert.ok(!result.recommendations.some((item) => item.message.includes('verification role')));
  assert.ok(result.botPermissions.missing.includes('Manage Roles'));
});

test('permission matrix distinguishes staff roles from ordinary roles', () => {
  const result = audit.permissionMatrix(makeGuild(), ['role-staff']);
  assert.equal(result.roles.find((role) => role.id === 'role-staff').level, 'Staff');
  assert.equal(result.roles.find((role) => role.id === 'role-admin').level, 'Member');
  assert.equal(result.levels.length, 4);
});
