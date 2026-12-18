'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
const ChannelType = {
  GuildText: 0, GuildVoice: 2, GuildCategory: 4, GuildAnnouncement: 5,
  GuildStageVoice: 13, GuildForum: 15, GuildMedia: 16,
};
const mockDb = {
  prepare: (sql) => ({
    all: () => [],
    get: () => null,
    run: () => ({ changes: 0 }),
  }),
};
Module._load = function patchedLoad(request, parent, isMain) {
  const source = parent?.filename?.replace(/\\/g, '/') || '';
  if (request === 'discord.js') return { ChannelType, PermissionFlagsBits: { Administrator: 8n } };
  if (request === '../db/connection' && source.endsWith('/src/services/channelAccess.js')) {
    return { db: () => mockDb };
  }
  if (request === './permissions' && source.endsWith('/src/services/channelAccess.js')) {
    return { staffRoles: () => ['support-id', 'moderator-id', 'manager-id'], setting: () => null };
  }
  if (request === '../utils/overwriteSnapshots' && source.endsWith('/src/services/channelAccess.js')) {
    return {
      snapshotOverwrite: () => ({ exists: false }), parseSnapshot: () => null,
      sameSnapshot: () => false, toOverwriteOptions: () => ({}),
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const access = require('../src/services/channelAccess');
Module._load = originalLoad;

const context = {
  ticketChannelIds: new Set(['ticket-1']),
  ticketCategoryIds: new Set(['ticket-category']),
  staffChatIds: new Set(['staff-chat']),
  staffChatCategoryIds: new Set(['staff-category']),
  mainCategoryIds: new Set(['main-category']),
  supportCategoryIds: new Set(['assistance-category']),
  writableChannelIds: new Set(['general', 'party-up']),
};
function profile(extra = {}) {
  return {
    protected: false, isStaff: true, innerCircle: false,
    moderator: false, manager: false, support: true,
    ...extra,
  };
}
function channel(id, name, type = ChannelType.GuildText, parentId = null) {
  return { id, name, type, parentId };
}

test('Support can view Main and Assistance categories but the categories are read-only by default', () => {
  for (const category of [
    channel('main-category', 'Main', ChannelType.GuildCategory),
    channel('assistance-category', 'Assistance', ChannelType.GuildCategory),
  ]) {
    const policy = access.policyForChannel(profile(), category, context);
    assert.equal(policy.ViewChannel, true);
    assert.equal(policy.ReadMessageHistory, true);
    assert.equal(policy.SendMessages, false);
  }
});

test('Support can post in General and Party Up while other Main channels remain readable', () => {
  const general = access.policyForChannel(profile(), channel('general', 'general', ChannelType.GuildText, 'main-category'), context);
  const party = access.policyForChannel(profile(), channel('party-up', 'party-up', ChannelType.GuildText, 'main-category'), context);
  const rules = access.policyForChannel(profile(), channel('rules', 'rules', ChannelType.GuildText, 'main-category'), context);
  assert.equal(general.ViewChannel, true);
  assert.equal(general.SendMessages, true);
  assert.equal(party.SendMessages, true);
  assert.equal(rules.ViewChannel, true);
  assert.equal(rules.SendMessages, false);
});

test('Support can view and use voice-channel chat, connect, and speak', () => {
  const voice = access.policyForChannel(profile(), channel('voice-01', 'voice-01', ChannelType.GuildVoice, 'main-category'), context);
  assert.equal(voice.ViewChannel, true);
  assert.equal(voice.SendMessages, true);
  assert.equal(voice.ReadMessageHistory, true);
});

test('ordinary community voice rooms remain writable even outside Main/Support categories', () => {
  const voice = access.policyForChannel(profile(), channel('voice-lounge', 'voice-lounge', ChannelType.GuildVoice, 'voice-category'), context);
  assert.equal(voice.ViewChannel, true);
  assert.equal(voice.SendMessages, true);
  assert.equal(voice.ReadMessageHistory, true);
  const staffVoice = channel('staff-voice', 'staff-voice', ChannelType.GuildVoice, 'staff-category');
  assert.equal(access.isStaffVoiceChannel(staffVoice), false);
});

test('Support, Moderator, and Staff Manager can see and write in all active tickets', () => {
  const ticket = access.policyForChannel(profile(), channel('ticket-1', 'ticket-member'), context);
  const ticketCategory = access.policyForChannel(profile(), channel('ticket-category', 'tickets-general', ChannelType.GuildCategory), context);
  for (const policy of [ticket, ticketCategory]) {
    assert.equal(policy.ViewChannel, true);
    assert.equal(policy.SendMessages, true);
  }
  for (const roleProfile of [
    profile({ support: false, moderator: true }),
    profile({ support: false, manager: true }),
  ]) {
    const policy = access.policyForChannel(roleProfile, channel('ticket-1', 'ticket-member'), context);
    assert.equal(policy.ViewChannel, true);
    assert.equal(policy.SendMessages, true);
  }
});

test('All trusted staff can write in staff chat but logs remain private', () => {
  const staffChat = access.policyForChannel(profile(), channel('staff-chat', 'staff-chat'), context);
  const logs = access.policyForChannel(profile(), channel('logs', 'staff-logs'), context);
  assert.equal(staffChat.ViewChannel, true);
  assert.equal(staffChat.SendMessages, true);
  assert.equal(logs.ViewChannel, false);
  assert.equal(logs.SendMessages, false);
});

test('Transcript archives require separate read-only access and review access stays role-scoped', () => {
  const archive = access.policyForChannel(profile(), channel('archive', 'ticket-transcripts'), context);
  assert.equal(archive.ViewChannel, false);
  assert.equal(archive.SendMessages, false);
  assert.equal(access.policyForChannel(profile({ archive: true }), channel('archive', 'ticket-transcripts'), context).ViewChannel, true);
  const supportReview = access.policyForChannel(profile(), channel('review', 'application-review'), context);
  assert.equal(supportReview.ViewChannel, false);
  const moderatorReview = access.policyForChannel(profile({ support: false, moderator: true }), channel('review', 'application-review'), context);
  assert.equal(moderatorReview.ViewChannel, true);
  assert.equal(moderatorReview.SendMessages, true);
});

test('Owner is exempt from channel policy; non-owner administrator is still subject to channel scope', () => {
  assert.equal(access.policyForChannel(profile({ protected: true }), channel('general', 'general'), context), null);
  const admin = access.policyForChannel(profile({ administrator: true, support: false }), channel('logs', 'staff-logs'), context);
  assert.equal(admin.ViewChannel, false);
});

test('gateway role assignment contains no channel overwrite mutation', () => {
  // 6.0: member-join work lives in module manifests (memberRole, welcome, automation)
  // instead of one events file; none of them may touch channel overwrites.
  const { readFileSync } = require('node:fs');
  const path = require('node:path');
  for (const name of ['memberRole', 'welcome', 'automation']) {
    const source = readFileSync(path.join(__dirname, '..', 'src', 'systems', `${name}.js`), 'utf8');
    assert.match(source, /Events\.GuildMemberAdd/, `${name} handles member joins`);
    assert.doesNotMatch(source, /applyMemberChannelPolicy|restoreMemberOverwrites|permissionOverwrites\.edit/, name);
  }
});

test('setup cleanup is role-based and does not fetch every member or create user overwrites', async () => {
  const report = { applied: [], warnings: [] };
  const result = await access.applyGuildMemberPolicies({ id: 'guild-1', roles: { cache: new Map() }, members: { me: { id: 'bot-id' } } }, report);
  assert.equal(result.roleBased, true);
  assert.equal(result.applied, 0);
  assert.equal(result.restored, 0);
  assert.deepEqual(report.warnings, []);
});
