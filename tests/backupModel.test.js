'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSnapshot, buildRestorePlan } = require('../src/services/backupModel');

function collection(values) {
  return { values: () => values.values() };
}

test('snapshot preserves role/channel structure and excludes credential-like settings', () => {
  const role = { id: 'r1', name: 'Member', color: 22, hoist: false, mentionable: true, position: 3, permissions: { bitfield: 2048n }, managed: false };
  const channel = {
    id: 'c1', name: 'general', type: 0, parentId: 'cat1', rawPosition: 2,
    topic: 'welcome', nsfw: false, rateLimitPerUser: 0,
    permissionOverwrites: { cache: collection([{ id: 'r1', type: 0, allow: { bitfield: 1024n }, deny: { bitfield: 0n } }]) },
  };
  const guild = {
    id: 'g1', name: 'Erebus',
    roles: { cache: collection([role]) },
    channels: { cache: collection([channel]) },
  };
  const snapshot = buildSnapshot(guild, [
    { key: 'channels.support', value: '"c1"' },
    { key: 'external.webhook_secret', value: '"do-not-save"' },
  ]);
  assert.equal(snapshot.guildId, 'g1');
  assert.equal(snapshot.roles.length, 1);
  assert.equal(snapshot.channels[0].overwrites[0].id, 'r1');
  assert.deepEqual(snapshot.settings.map((item) => item.key), ['channels.support']);
});

test('restore planner only proposes missing resources and settings', () => {
  const snapshot = {
    version: 1,
    guildId: 'g1',
    roles: [
      { id: 'r1', name: 'Staff', position: 2 },
      { id: 'r2', name: 'Member', position: 1 },
    ],
    channels: [
      { id: 'c1', name: 'general', type: 0 },
      { id: 'c2', name: 'tickets', type: 0 },
      { id: 'c3', name: 'old-thread', type: 11 },
    ],
    settings: [
      { key: 'channels.support', value: '"c2"' },
      { key: 'logging.default', value: '"c4"' },
    ],
  };
  const current = {
    roles: [{ id: 'new-r1', name: 'Staff', managed: false }],
    channels: [{ id: 'new-c1', name: 'general', type: 0 }],
    settings: [{ key: 'channels.support' }],
  };
  const plan = buildRestorePlan(snapshot, current);
  assert.equal(plan.rolesToCreate.length, 1);
  assert.equal(plan.rolesToCreate[0].name, 'Member');
  assert.deepEqual(plan.roleMap, { r1: 'new-r1' });
  assert.deepEqual(plan.channelMap, { c1: 'new-c1' });
  assert.equal(plan.channelsToCreate.length, 1);
  assert.equal(plan.channelsToCreate[0].name, 'tickets');
  assert.equal(plan.unsupportedChannels[0].name, 'old-thread');
  assert.deepEqual(plan.settingsToRestore.map((item) => item.key), ['logging.default']);
});
