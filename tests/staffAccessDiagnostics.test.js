'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionsBitField, PermissionFlagsBits: Bits } = require('discord.js');
const { connect, close, db, migrate } = require('../src/db/connection');
const { setSetting } = require('../src/services/permissions');
const config = require('../src/config');
const access = require('../src/services/staffAccess');

function fixture() {
  const everyone = { id: 'guild', name: '@everyone' };
  const staff = { id: 'support', name: 'EREBUS | Support' };
  const manager = { id: 'manager', name: 'EREBUS | Staff Manager' };
  const moderator = { id: 'moderator', name: 'EREBUS | Moderator' };
  const bot = { id: 'bot', roles: { highest: { comparePositionTo: () => 1 } } };
  const roles = new Map([everyone, staff, manager, moderator].map((role) => [role.id, role]));
  const guild = { id: 'guild', ownerId: 'owner', roles: { everyone, cache: roles }, members: { me: bot },
    channels: { cache: new Map() } };
  const member = { id: 'member', roles: { cache: new Map([[everyone.id, everyone]]) }, permissions: new PermissionsBitField(0n) };
  const memberOverwrites = (channel, id, allow, deny) => channel.permissionOverwrites.cache.set(id, {
    id, allow: new PermissionsBitField(allow), deny: new PermissionsBitField(deny),
  });
  const add = (id, name, type, parent = null, publicChannel = false) => {
    const channel = {
      id, name, type, guild, parent, parentId: parent?.id, permissionOverwrites: { cache: new Map() },
      permissionsFor(subject) {
        if (subject.id === 'bot') return new PermissionsBitField(Bits.ManageRoles);
        if (subject.permissions?.has(Bits.Administrator)) return new PermissionsBitField(PermissionsBitField.All);
        let mask = publicChannel ? Bits.ViewChannel | Bits.Connect : 0n;
        const cache = channel.permissionOverwrites.cache;
        const selected = subject.roles ? [...subject.roles.cache.keys()] : [subject.id];
        const applied = selected.map((id) => cache.get(id)).filter(Boolean);
        for (const overwrite of applied) mask &= ~overwrite.deny.bitfield;
        for (const overwrite of applied) mask |= overwrite.allow.bitfield;
        if (subject.roles && cache.has(subject.id)) {
          const own = cache.get(subject.id);
          mask = (mask & ~own.deny.bitfield) | own.allow.bitfield;
        }
        return new PermissionsBitField(mask);
      },
    };
    guild.channels.cache.set(id, channel);
    return channel;
  };
  const main = add('main', 'Community hub', ChannelType.GuildCategory);
  const support = add('assistance', 'Assistance', ChannelType.GuildCategory);
  const general = add('general', 'Lounge', ChannelType.GuildText, main);
  add('other-general', 'General', ChannelType.GuildText, main);
  const party = add('party-up', 'Party Up', ChannelType.GuildText, main);
  const rules = add('rules', 'Read me', ChannelType.GuildText, main);
  const intake = add('intake', 'Start a ticket', ChannelType.GuildText, support);
  const voice = add('voice', 'Voice Room', ChannelType.GuildVoice, main, true);
  const staffChat = add('staff-chat', 'Staff Chat', ChannelType.GuildText);
  const archive = add('transcripts', 'Transcripts', ChannelType.GuildText, support);
  const privateVoice = add('private-voice', 'Security Voice', ChannelType.GuildVoice);
  const ticket = add('open-ticket', 'ticket-member', ChannelType.GuildText);
  setSetting(guild.id, 'staff.access.main', main.id);
  setSetting(guild.id, 'staff.access.general', general.id);
  setSetting(guild.id, 'channels.ticketTranscripts', archive.id);
  db().prepare(`INSERT INTO tickets (id, guild_id, channel_id, category, opener_id, status, created_at)
    VALUES (1, 'guild', 'open-ticket', 'general', 'opener', 'open', 1)`).run();
  // 6.0 grants access by role ID only. Startup converts 5.x name-based staff roles once
  // (kernel.convertLegacyRoles); run that conversion here as the bot would on upgrade.
  require('../src/security/authz').migrateLegacyRoles(guild);
  return { guild, member, staff, manager, moderator, main, support, general, party, rules, intake, voice, staffChat, archive, privateVoice, ticket, memberOverwrites };
}

test.beforeEach(() => { connect(':memory:'); migrate(); });
test.afterEach(() => close());

test('each staff role alone grants the reviewed policy with no member overwrite', () => {
  const f = fixture();
  const scope = access.scope(f.guild);
  assert.equal(scope.bindings.general, f.general.id);
  assert.equal(scope.channels.find(({ channel }) => channel.id === 'other-general').policy.SendMessages, false);
  assert.equal(scope.channels.some(({ channel }) => channel.id === f.archive.id || channel.id === f.privateVoice.id), false);
  for (const role of [f.staff, f.moderator, f.manager]) {
    for (const { channel, policy } of scope.channels) {
      const mask = Object.keys(policy).filter((name) => policy[name]).reduce((bits, name) => bits | Bits[name], 0n);
      f.memberOverwrites(channel, role.id, mask, 0n);
    }
    assert.equal(f.general.permissionsFor(f.member).has(Bits.SendMessages), false);
    f.member.roles.cache.set(role.id, role);
    const report = access.inspect(f.guild, f.member);
    for (const channel of [f.general, f.party, f.voice, f.staffChat, f.ticket]) {
      assert.equal(channel.permissionsFor(f.member).has(Bits.SendMessages), true);
      assert.equal(channel.permissionOverwrites.cache.has(f.member.id), false);
    }
    for (const channel of [f.main, f.support, f.rules, f.intake]) {
      assert.equal(channel.permissionsFor(f.member).has(Bits.ViewChannel), true);
      assert.equal(channel.permissionsFor(f.member).has(Bits.SendMessages), false);
    }
    const voice = report.channels.find((entry) => entry.id === f.voice.id);
    assert.equal(voice.effective.Connect, true);
    assert.equal(voice.effective.Speak, false);
    assert.equal(report.plan.length, 0);
    assert.equal(f.archive.permissionsFor(f.member).has(Bits.ViewChannel), false);
    f.member.roles.cache.delete(role.id);
  }
});

test('only the recorded, still-matching member restriction enters the repair plan', () => {
  const f = fixture();
  f.member.roles.cache.set(f.staff.id, f.staff);
  f.memberOverwrites(f.general, f.staff.id, Bits.ViewChannel | Bits.SendMessages | Bits.ReadMessageHistory, 0n);
  f.memberOverwrites(f.general, f.member.id, 0n, Bits.SendMessages);
  f.memberOverwrites(f.party, f.member.id, 0n, Bits.ViewChannel);
  db().prepare(`INSERT INTO setup_managed_overwrites (guild_id, channel_id, target_id, original_state, managed_state, updated_at)
    VALUES (?, ?, ?, ?, ?, 1)`).run(f.guild.id, f.general.id, f.member.id,
    JSON.stringify({ exists: false, allow: '0', deny: '0' }),
    JSON.stringify({ exists: true, allow: '0', deny: Bits.SendMessages.toString() }));
  const report = access.inspect(f.guild, f.member);
  assert.deepEqual(report.plan.filter((entry) => entry.restoreMember).map((entry) => entry.channelId), [f.general.id]);
  assert.equal(report.channels.find((entry) => entry.id === f.party.id).memberRestriction, 'manual or unknown overwrite');
  f.memberOverwrites(f.general, f.member.id, 0n, Bits.SendMessages | Bits.ViewChannel);
  assert.equal(access.inspect(f.guild, f.member).plan.some((entry) => entry.restoreMember), false);
});

test('Administrator is reported and is not silently edited or granted owner approval', () => {
  const f = fixture();
  f.member.roles.cache.set(f.staff.id, f.staff);
  f.member.permissions = new PermissionsBitField(Bits.Administrator);
  const report = access.inspect(f.guild, f.member);
  assert.equal(report.administrator, true);
  assert.equal(report.owner, false);
  assert.equal(report.plan.length, 0);
  assert.throws(() => access.requireOwner({ guild: f.guild, user: f.member }), /authorized EREBUS owner/i);
});

test('the configured EREBUS owner can approve setup while ordinary admins cannot', () => {
  const f = fixture();
  const previous = new Set(config.ownerSet);
  try {
    config.ownerSet.add(f.member.id);
    assert.doesNotThrow(() => access.requireOwner({ guild: f.guild, user: f.member }));
  } finally {
    config.ownerSet.clear();
    for (const id of previous) config.ownerSet.add(id);
  }
});

test('the Discord server owner and explicit EREBUS Owner role can approve setup', () => {
  const f = fixture();
  assert.doesNotThrow(() => access.requireOwner({ guild: f.guild, user: { id: f.guild.ownerId } }));
  const role = { id: 'erebus-owner', name: 'EREBUS | Owner', managed: false };
  f.guild.roles.cache.set(role.id, role);
  f.member.roles.cache.set(role.id, role);
  // A role created after the upgrade grants nothing by name alone...
  assert.throws(() => access.requireOwner({ guild: f.guild, member: f.member, user: f.member }), /authorized EREBUS Owner/i);
  // ...until the server owner maps it to the Owner tier by ID.
  require('../src/security/authz').assignRole(f.guild.id, role.id, 'owner');
  assert.doesNotThrow(() => access.requireOwner({ guild: f.guild, member: f.member, user: f.member }));
});
