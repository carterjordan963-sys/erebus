'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('staffAccess');

const { AttachmentBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const { db } = require('../db/connection');
const { staffRoles, archiveRoleIds, setting, settings, levelOf, LEVELS, UserError } = require('./permissions');
const { norm, isMainCategory, isSupportCategory, isStaffChatChannel, isStaffVoiceChannel, isPrivateChannel,
  isInnerCircleRole, restoreMemberOverwrites } = require('./channelAccess');
const { snapshotOverwrite, parseSnapshot, sameSnapshot, projectOverwrite } = require('../utils/overwriteSnapshots');
const audit = require('./audit');
const embeds = require('./embeds');
const ui = require('./components');
const interactions = require('../core/interactions');

const BINDINGS = {
  main: { label: 'Main category', types: [ChannelType.GuildCategory], matches: isMainCategory },
  support: { label: 'Assistance category', types: [ChannelType.GuildCategory], matches: isSupportCategory },
  general: { label: 'General', types: [ChannelType.GuildText], previous: 'channels.general', matches: (channel) => norm(channel.name) === 'general' },
  partyUp: { label: 'Party Up', types: [ChannelType.GuildText], previous: 'channels.partyUp', matches: (channel) => norm(channel.name) === 'party-up' },
  staffChat: { label: 'Staff Chat', types: [ChannelType.GuildText], previous: 'channels.staffChat', matches: isStaffChatChannel },
};
const DIRECT_CHANNELS = new Set([
  ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia,
  ChannelType.GuildVoice, ChannelType.GuildStageVoice,
]);
const TRACKED_FLAGS = ['ViewChannel', 'ReadMessageHistory', 'SendMessages', 'SendMessagesInThreads',
  'CreatePublicThreads', 'CreatePrivateThreads', 'Connect', 'Speak'];

function requireOwner(interaction) {
  const member = interaction?.member || interaction?.user;
  if (!interaction?.guild || levelOf(member, interaction.guild) < LEVELS.owner) {
    throw new UserError('Only the Discord server owner or an authorized EREBUS Owner can approve changes to staff access.');
  }
}

function resolveBindings(guild) {
  const channels = [...guild.channels.cache.values()];
  const bindings = {};
  const unresolved = [];
  for (const [key, rule] of Object.entries(BINDINGS)) {
    const explicit = setting(guild.id, `staff.access.${key}`) || (rule.previous && setting(guild.id, rule.previous));
    const bound = explicit
      ? [guild.channels.cache.get(String(explicit))].filter((channel) => rule.types.includes(channel?.type))
      : channels.filter((channel) => rule.types.includes(channel.type) && rule.matches(channel));
    if (bound.length === 1) bindings[key] = String(bound[0].id);
    else unresolved.push({ purpose: rule.label, configuredId: explicit || null, candidates: bound.map((channel) => channel.id) });
  }
  return { bindings, unresolved };
}

function staffPolicy(view, send = false) {
  return {
    ViewChannel: view, ReadMessageHistory: view, SendMessages: send, SendMessagesInThreads: false,
    CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: view,
  };
}

function scope(guild) {
  const { bindings, unresolved } = resolveBindings(guild);
  const areas = new Set([bindings.main, bindings.support].filter(Boolean));
  const chat = new Set([bindings.general, bindings.partyUp, bindings.staffChat].filter(Boolean));
  const rows = db().prepare(`SELECT id, channel_id, opener_id FROM tickets WHERE guild_id = ? AND status IN ('open','closing')`).all(guild.id);
  const tickets = new Map(rows.map((row) => [String(row.channel_id), row]));
  const allSettings = settings(guild.id);
  const protectedIds = new Set(Object.entries(allSettings).filter(([key]) =>
    key.startsWith('logging.') || ['channels.ticketTranscripts', 'channels.security', 'channels.staff',
      'channels.applicationReview', 'channels.vouchReview', 'channels.purchaseAdmin'].includes(key))
    .map(([, value]) => String(value)));
  const channels = [];
  for (const channel of guild.channels.cache.values()) {
    const id = String(channel.id);
    const category = areas.has(id);
    const inside = areas.has(String(channel.parentId));
    const voice = isStaffVoiceChannel(channel)
      && (inside || channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) === true);
    const ticket = tickets.get(id);
    if (protectedIds.has(id)) continue;
    if (ticket || category || id === bindings.staffChat
      || (!isPrivateChannel(channel) && (inside || chat.has(id) || voice))) {
      if (category || DIRECT_CHANNELS.has(channel.type) || channel.isThread?.()) {
        const policy = staffPolicy(true, Boolean(ticket || chat.has(id) || voice));
        channels.push({ channel, policy, ticket, voice, thread: Boolean(channel.isThread?.()) });
      }
    }
  }
  return { bindings, unresolved, channels, missingTickets: rows.filter((row) => !guild.channels.cache.has(row.channel_id)) };
}

function canEdit(guild, channel, role) {
  const bot = guild.members.me;
  return Boolean(bot && channel.permissionOverwrites && channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageRoles)
    && (!role || bot.roles.highest.comparePositionTo(role) > 0));
}

function snapshot(channel, id) {
  return snapshotOverwrite(channel?.permissionOverwrites?.cache.get(String(id)));
}

function inspect(guild, member) {
  const mapped = scope(guild);
  const roles = [...member.roles.cache.values()];
  const roleIds = new Set(roles.map((role) => String(role.id)));
  const targetIds = staffRoles(guild.id, guild).filter((id) => {
    const role = guild.roles.cache.get(String(id));
    return role && !role.managed && !isInnerCircleRole(role) && roleIds.has(String(id));
  });
  const admin = member.permissions.has(PermissionFlagsBits.Administrator);
  const archive = archiveRoleIds(guild.id);
  const records = db().prepare(`SELECT channel_id, original_state, managed_state FROM setup_managed_overwrites
    WHERE guild_id = ? AND target_id = ?`).all(guild.id, member.id);
  const legacy = new Map(records.map((row) => [String(row.channel_id), row]));
  const plan = [];
  const channels = mapped.channels.map(({ channel, policy, ticket, voice, thread }) => {
    const expected = targetIds.length ? policy : null;
    const permissions = channel.permissionsFor(member);
    const effective = Object.fromEntries(TRACKED_FLAGS.filter((key) => voice || !['Connect', 'Speak'].includes(key))
      .map((key) => [key, Boolean(permissions?.has(PermissionFlagsBits[key]))]));
    const mismatches = expected && TRACKED_FLAGS.filter((key) => Object.hasOwn(expected, key) && effective[key] !== expected[key]);
    const ids = [...new Set([String(guild.id), ...roleIds, String(member.id)])];
    const source = thread ? channel.parent : channel;
    const memberOverwrite = snapshot(source, member.id);
    const before = ids.map((id) => ({ id, ...snapshot(source, id) })).filter((row) => row.exists);
    const category = channel.parent?.type === ChannelType.GuildCategory ? channel.parent : channel.parent?.parent;
    const categoryOverwrites = ids.map((id) => ({ id, ...snapshot(category, id) })).filter((row) => row.exists);
    const blocked = !admin && expected && Boolean(BigInt(memberOverwrite.deny)
      & (PermissionFlagsBits.ViewChannel | (policy.SendMessages ? PermissionFlagsBits.SendMessages : 0n)));
    const row = legacy.get(String(channel.id));
    const prior = parseSnapshot(row?.original_state);
    const invited = ticket && (String(ticket.opener_id) === String(member.id) || db().prepare(
      'SELECT 1 FROM ticket_participants WHERE ticket_id = ? AND user_id = ?',
    ).get(ticket.id, member.id));
    const reversible = Boolean(blocked && !invited && prior && sameSnapshot(memberOverwrite, row?.managed_state));
    if (expected && !thread && !admin && mismatches?.length) {
      for (const id of targetIds) {
        const current = snapshot(channel, id);
        const proposed = projectOverwrite(current, expected, PermissionFlagsBits);
        if (!sameSnapshot(current, proposed) && canEdit(guild, channel, guild.roles.cache.get(id))) {
          plan.push({ channelId: channel.id, targetId: id, before: current, after: proposed, permissions: expected });
        }
      }
    }
    if (reversible && !thread && canEdit(guild, channel)) {
      plan.push({ channelId: channel.id, targetId: String(member.id), before: memberOverwrite, after: prior, restoreMember: true });
    }
    return {
      id: channel.id, name: channel.name, type: channel.type, parentId: channel.parentId,
      expected, effective, mismatches: mismatches || [], before, categoryOverwrites,
      memberRestriction: blocked ? (reversible ? 'recorded EREBUS overwrite' : 'manual or unknown overwrite') : null,
      botCanEdit: canEdit(guild, channel),
      threadMembershipCached: thread ? Boolean(channel.members?.cache.has(String(member.id))) : undefined,
    };
  });
  return {
    guildId: guild.id, memberId: member.id, roles: roles.map(({ id, name }) => ({ id, name })), staffRoleIds: targetIds,
    archiveRoleIds: archive, administrator: admin, owner: String(member.id) === String(guild.ownerId),
    bindings: mapped.bindings, unresolved: mapped.unresolved, missingTickets: mapped.missingTickets, channels, plan,
  };
}

function reportFile(report, name = 'erebus-staff-access.json') {
  return new AttachmentBuilder(Buffer.from(JSON.stringify(report, null, 2), 'utf8'), { name });
}

async function preview(interaction, userId) {
  requireOwner(interaction);
  await interaction.deferReply({ ephemeral: true });
  const guild = interaction.guild;
  const member = await guild.members.fetch({ user: userId, force: true }).catch(() => null);
  if (!member) throw new UserError('Choose a current member of this server.');
  await guild.channels.fetch();
  const report = inspect(guild, member);
  const setup = require('../systems/setup');
  const runId = report.plan.length ? setup.savePlan(guild.id, interaction.user.id, {
    kind: 'staff-access', memberId: member.id, targets: report.plan,
  }) : null;
  const card = ui.card({
    eyebrow: 'EREBUS / Staff access',
    title: 'Review staff permissions',
    description: `${report.channels.length} channels checked for <@${member.id}>. The report includes the exact role and channel IDs and proposed overwrites.`,
    sections: [
      { title: 'Current access', body: `${report.staffRoleIds.length} staff roles · ${report.channels.filter((entry) => entry.mismatches.length).length} channels need review · ${report.unresolved.length} missing or ambiguous bindings` },
      ...(report.administrator && !report.owner ? [{ title: 'Administrator', body: 'This member’s Administrator permission bypasses channel overwrites.' }] : []),
      { title: 'Proposed repairs', body: `${report.plan.length} overwrite changes. Apply only after reviewing the attachment. This preview expires in ten minutes.` },
    ],
    controls: runId ? [ui.actionRow(ui.button(interactions.cid('setup', 'staffAccessApply', runId), 'Apply reviewed changes', 1))] : [],
  });
  const name = 'erebus-staff-access.json';
  return interactions.respond(interaction, ui.message([card, ui.attachedFile(name)], {
    ephemeral: true, files: [reportFile(report, name)], allowedMentions: { parse: [] },
  }));
}

mod.button('setup', 'staffAccessApply', async ({ interaction, args }) => {
  requireOwner(interaction);
  const setup = require('../systems/setup');
  const row = setup.loadPlan(args[0]);
  const plan = row && JSON.parse(row.plan);
  if (plan?.kind !== 'staff-access' || !setup.claimPlan(args[0], interaction.guildId, interaction.user.id)) {
    throw new UserError('This access preview has expired or was already used. Run `/setup access` again.');
  }
  const guild = interaction.guild;
  const result = [];
  try {
    await interaction.deferReply({ ephemeral: true });
    const member = await guild.members.fetch({ user: plan.memberId, force: true });
    await guild.channels.fetch();
    const fresh = inspect(guild, member);
    const current = new Map(fresh.plan.map((item) => [`${item.channelId}:${item.targetId}`, item]));
    for (const item of plan.targets) {
      const channel = guild.channels.cache.get(item.channelId);
      const candidate = current.get(`${item.channelId}:${item.targetId}`);
      if (!channel || !candidate || !sameSnapshot(item.before, candidate.before) || !sameSnapshot(item.after, candidate.after)) {
        result.push({ ...item, result: 'changed since preview' });
        continue;
      }
      try {
        const outcome = item.restoreMember
          ? await restoreMemberOverwrites(guild, member.id, { channelIds: [item.channelId] }).then((record) => record.restored === 1)
          : await setup.applyManagedOverwrite(guild, channel, item.targetId, item.permissions, 'EREBUS owner-approved staff access repair')
            .then((record) => record.applied);
        result.push({ ...item, result: outcome ? 'applied' : 'manual or incomplete overwrite preserved' });
      } catch (error) {
        result.push({ ...item, result: 'Discord rejected the change', code: error.code || null });
      }
    }
    await guild.channels.fetch();
    const verification = inspect(guild, member);
    setup.markPlan(args[0], 'applied');
    audit.record({
      guildId: guild.id, kind: 'setup', actorId: interaction.user.id, targetId: member.id,
      detail: { action: 'staff-access.repair', runId: args[0], result },
    });
    return interaction.editReply({
      embeds: [embeds.info({ title: 'Staff access repair finished', description: `${result.filter((item) => item.result === 'applied').length} changes applied. The report includes skipped changes and effective permissions after repair.` })],
      files: [reportFile({ result, verification }, 'erebus-staff-access-result.json')],
    });
  } catch (error) {
    setup.markPlan(args[0], 'failed', error.message);
    throw error;
  }
});

module.exports = { BINDINGS, requireOwner, resolveBindings, scope, inspect, preview, staffPolicy };

module.exports.manifest = mod.manifest;
