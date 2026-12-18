'use strict';

const { ChannelType, OverwriteType, PermissionFlagsBits } = require('discord.js');
const { db } = require('../db/connection');
const { staffRoles, setting } = require('./permissions');
const { snapshotOverwrite, parseSnapshot, sameSnapshot, toOverwriteOptions } = require('../utils/overwriteSnapshots');

const STAFF_CHAT_NAMES = new Set(['staff-chat', 'team-chat', 'staff-room']);
const MAIN_CATEGORY_NAMES = new Set(['main', 'main-channels', 'main-server', 'community', 'community-main']);
const SUPPORT_CATEGORY_NAMES = new Set(['assistance', 'support', 'support-channels', 'support-center', 'help-desk', 'help']);
const STAFF_WRITABLE_CHANNEL_NAMES = new Set(['general', 'community-chat', 'party-up', 'looking-for-group', 'lfg']);
const PRIVATE_CHANNEL = /(?:^|[-_ ])(?:staff-logs?|mod-logs?|admin-logs?|bot-logs?|server-logs?|logs?|audit-log|ticket-transcripts?|ticket-archive|transcripts?|security|operations|internal|application-review|staff-applications|vouch-review|review-queue|payment-management|payments-management|billing-team|order-management|orders-management)(?:$|[-_ ])/i;
const REVIEW_CHANNEL = /(?:^|[-_ ])(?:application-review|staff-applications|vouch-review|review-queue)(?:$|[-_ ])/i;
const TRANSCRIPT_CHANNEL = /(?:^|[-_ ])(?:ticket-transcripts?|ticket-archive|transcripts?)(?:$|[-_ ])/i;
const TEXT_TYPES = new Set([
  ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildCategory,
  ChannelType.GuildForum, ChannelType.GuildMedia, ChannelType.GuildVoice, ChannelType.GuildStageVoice,
].filter((value) => value !== undefined));
const MANAGED_PERMISSION_NAMES = [
  'ViewChannel', 'ReadMessageHistory', 'SendMessages', 'SendMessagesInThreads',
  'CreatePublicThreads', 'CreatePrivateThreads', 'UseApplicationCommands',
];

function norm(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function isInnerCircleRole(role) {
  const name = norm(role?.name);
  return name === 'inner-circle' || name === 'erebus-inner-circle' || name.endsWith('-inner-circle');
}

function isOwnerRole(role) {
  const name = norm(role?.name);
  return name === 'owner' || name === 'erebus-owner' || name === 'server-owner';
}

function isStaffChatChannel(channel) {
  return Boolean(channel && channel.type !== ChannelType.GuildCategory && STAFF_CHAT_NAMES.has(norm(channel.name)));
}

function isMainCategory(channel) {
  return Boolean(channel && channel.type === ChannelType.GuildCategory && MAIN_CATEGORY_NAMES.has(norm(channel.name)));
}

function isSupportCategory(channel) {
  return Boolean(channel && channel.type === ChannelType.GuildCategory && SUPPORT_CATEGORY_NAMES.has(norm(channel.name)));
}

function isMainOrSupportCategory(channel) {
  return isMainCategory(channel) || isSupportCategory(channel);
}

function isVoiceChatChannel(channel) {
  return Boolean(channel && [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type));
}

function isStaffVoiceChannel(channel) {
  if (!isVoiceChatChannel(channel)) return false;
  const name = norm(channel.name);
  const parent = norm(channel.parent?.name || channel.guild?.channels?.cache?.get?.(channel.parentId)?.name);
  const privateVoiceName = /^(?:staff|team|mod|moderator|admin|operations|internal|security)(?:-|$)/;
  return !isPrivateChannel(channel) && !privateVoiceName.test(name) && !privateVoiceName.test(parent);
}

function isReviewChannel(channel) {
  const name = norm(channel?.name);
  const parent = norm(channel?.parent?.name || channel?.guild?.channels?.cache?.get?.(channel?.parentId)?.name);
  return REVIEW_CHANNEL.test(name) || REVIEW_CHANNEL.test(parent);
}

function isTranscriptArchive(channel) {
  if (!channel) return false;
  const name = norm(channel.name);
  const parent = norm(channel.parent?.name || channel.guild?.channels?.cache?.get?.(channel.parentId)?.name);
  return TRANSCRIPT_CHANNEL.test(name) || TRANSCRIPT_CHANNEL.test(parent);
}

function isPrivateChannel(channel) {
  if (!channel) return false;
  const name = norm(channel.name);
  const parent = norm(channel.parent?.name || channel.guild?.channels?.cache?.get?.(channel.parentId)?.name);
  if (PRIVATE_CHANNEL.test(name) || PRIVATE_CHANNEL.test(parent)) return true;
  // Staff-only containers remain private to ordinary staff as well; only the
  // exact staff-chat channel and approved review/archive channels are allowed.
  const privateContainers = /^(?:staff|team|administration|admin|moderation|mod-team|operations|internal|security)$/;
  return (channel.type === ChannelType.GuildCategory && privateContainers.test(name)) || privateContainers.test(parent);
}

function activeTicketContext(guild) {
  const rows = db().prepare(`SELECT channel_id FROM tickets WHERE guild_id = ? AND status IN ('open','closing')`).all(guild.id);
  const ticketChannelIds = new Set(rows.map((row) => String(row.channel_id)));
  const ticketCategoryIds = new Set();
  for (const key of ['general', 'purchase', 'order', 'payment', 'report', 'partnership', 'other']) {
    const id = setting(guild.id, `ticket.categories.${key}`, null);
    if (id && guild.channels.cache.get(String(id))?.type === ChannelType.GuildCategory) ticketCategoryIds.add(String(id));
  }
  for (const channelId of ticketChannelIds) {
    const channel = guild.channels.cache.get(channelId);
    if (channel?.parentId) ticketCategoryIds.add(String(channel.parentId));
  }
  for (const channel of guild.channels.cache.values()) {
    if (channel.type === ChannelType.GuildCategory && /^tickets?-/.test(norm(channel.name))) ticketCategoryIds.add(String(channel.id));
  }
  const staffChatChannels = [...guild.channels.cache.values()].filter(isStaffChatChannel);
  const staffChatIds = new Set(staffChatChannels.map((channel) => String(channel.id)));
  const staffChatCategoryIds = new Set(staffChatChannels.map((channel) => channel.parentId).filter(Boolean).map(String));
  const mainCategoryIds = new Set([...guild.channels.cache.values()].filter(isMainCategory).map((channel) => String(channel.id)));
  const supportCategoryIds = new Set([...guild.channels.cache.values()].filter(isSupportCategory).map((channel) => String(channel.id)));
  const writableChannelIds = new Set([...guild.channels.cache.values()]
    .filter((channel) => channel.type !== ChannelType.GuildCategory && STAFF_WRITABLE_CHANNEL_NAMES.has(norm(channel.name)))
    .map((channel) => String(channel.id)));
  for (const key of ['general', 'partyUp']) {
    const id = setting(guild.id, `channels.${key}`, null);
    if (id && guild.channels.cache.has(String(id))) writableChannelIds.add(String(id));
  }
  return { ticketChannelIds, ticketCategoryIds, staffChatIds, staffChatCategoryIds, mainCategoryIds, supportCategoryIds, writableChannelIds };
}

function memberProfile(member, guild, context) {
  const roleIds = new Set(member?.roles?.cache?.keys ? [...member.roles.cache.keys()].map(String) : []);
  const roles = [...roleIds].map((id) => guild.roles.cache.get(id)).filter(Boolean);
  const staffIds = new Set(staffRoles(guild.id, guild).map(String));
  const innerCircle = roles.some(isInnerCircleRole);
  const ownerRole = roles.some(isOwnerRole);
  const isServerOwner = String(member?.id || '') === String(guild.ownerId || '');
  let administrator = false;
  try { administrator = Boolean(member.permissions?.has?.(PermissionFlagsBits.Administrator)); } catch { /* raw member permission may be unavailable */ }
  const isStaff = administrator || innerCircle || roles.some((role) => staffIds.has(String(role.id)));
  const roleNames = roles.map((role) => norm(role.name));
  const moderator = roleNames.some((name) => /(?:^|-)moderator(?:s)?(?:$|-)|(?:^|-)mod(?:s)?(?:$|-)|moderation/.test(name));
  const support = roleNames.some((name) => /(?:^|-)support(?:$|-)|helper/.test(name));
  const manager = roleNames.some((name) => /staff-manager|team-manager/.test(name));
  return {
    roles, roleIds, isStaff, innerCircle, ownerRole, isServerOwner, administrator,
    moderator, support, manager,
    // Only the actual server owner and the explicitly named EREBUS Owner role
    // are exempt. Administrator is recorded separately because Discord's
    // Administrator permission bypasses channel overwrites and must be flagged.
    protected: isServerOwner || ownerRole,
  };
}

function policyForChannel(member, channel, context) {
  // This is a diagnostic/policy description only. Actual authorization is
  // applied to role overwrites in setup.js. Never create per-member denies:
  // they override a role's legitimate allow and were the reason a newly
  // assigned Support member had to be manually added to channels.
  if (!member || !channel || member.protected || !member.isStaff) return null;
  const id = String(channel.id);
  const isTicket = context.ticketChannelIds.has(id);
  const isTicketCategory = channel.type === ChannelType.GuildCategory && context.ticketCategoryIds.has(id);
  const isStaffChat = context.staffChatIds.has(id) || isStaffChatChannel(channel);
  const categoryId = String(channel.parentId || '');
  const inMainOrSupport = context.mainCategoryIds?.has(id) || context.supportCategoryIds?.has(id)
    || context.mainCategoryIds?.has(categoryId) || context.supportCategoryIds?.has(categoryId);

  if (isTicket || isTicketCategory || isStaffChat || isMainOrSupportCategory(channel) || inMainOrSupport || isStaffVoiceChannel(channel)) {
    const writable = isTicket || isTicketCategory || isStaffChat
      || (context.writableChannelIds?.has(id) ?? STAFF_WRITABLE_CHANNEL_NAMES.has(norm(channel.name)))
      || isStaffVoiceChannel(channel);
    return {
      ViewChannel: true,
      ReadMessageHistory: true,
      SendMessages: Boolean(writable),
      SendMessagesInThreads: Boolean(writable),
      CreatePublicThreads: Boolean(writable),
      CreatePrivateThreads: Boolean(writable),
      UseApplicationCommands: true,
    };
  }

  if (isTranscriptArchive(channel) && member.archive) {
    return {
      ViewChannel: true, ReadMessageHistory: true, SendMessages: false,
      SendMessagesInThreads: false, CreatePublicThreads: false,
      CreatePrivateThreads: false, UseApplicationCommands: false,
    };
  }

  if (isReviewChannel(channel) && (member.manager || member.moderator)) {
    return {
      ViewChannel: true, ReadMessageHistory: true, SendMessages: true,
      SendMessagesInThreads: true, CreatePublicThreads: false,
      CreatePrivateThreads: false, UseApplicationCommands: true,
    };
  }

  if (isPrivateChannel(channel)) {
    return {
      ViewChannel: false, ReadMessageHistory: false, SendMessages: false,
      SendMessagesInThreads: false, CreatePublicThreads: false,
      CreatePrivateThreads: false, UseApplicationCommands: false,
    };
  }

  return {
    ViewChannel: true, ReadMessageHistory: true, SendMessages: false,
    SendMessagesInThreads: false, CreatePublicThreads: false,
    CreatePrivateThreads: false, UseApplicationCommands: true,
  };
}

async function restoreMemberOverwrites(guild, memberId, { channelIds = null } = {}) {
  const database = db();
  const rows = database.prepare(`SELECT channel_id, original_state, managed_state FROM setup_managed_overwrites
    WHERE guild_id = ? AND target_id = ?`).all(guild.id, String(memberId));
  let restored = 0;
  let preserved = 0;
  for (const row of rows) {
    if (channelIds && !channelIds.includes(String(row.channel_id))) continue;
    const channel = guild.channels.cache.get(String(row.channel_id));
    if (!channel?.permissionOverwrites) {
      preserved += 1;
      continue;
    }
    const current = snapshotOverwrite(channel.permissionOverwrites.cache.get(String(memberId)));
    const original = parseSnapshot(row.original_state);
    const managed = parseSnapshot(row.managed_state);
    if (managed && sameSnapshot(current, managed) && original) {
      try {
        if (original.exists) {
          await channel.permissionOverwrites.edit(String(memberId), toOverwriteOptions(original, PermissionFlagsBits), {
            type: OverwriteType.Member,
            reason: 'EREBUS owner-approved restoration of the prior member overwrite',
          });
        } else {
          await channel.permissionOverwrites.delete(String(memberId), 'EREBUS access policy: remove obsolete managed member overwrite');
        }
        database.prepare('DELETE FROM setup_managed_overwrites WHERE guild_id = ? AND channel_id = ? AND target_id = ?')
          .run(guild.id, row.channel_id, String(memberId));
        restored += 1;
      } catch {
        // Keep the snapshot for the next reconciliation attempt.
        preserved += 1;
      }
    } else {
      // Preserve any owner/staff manual edit made after EREBUS applied its policy.
      preserved += 1;
    }
  }
  return { restored, preserved };
}

async function applyGuildMemberPolicies(guild, report = null) {
  const rows = db().prepare(`SELECT DISTINCT target_id FROM setup_managed_overwrites WHERE guild_id = ?`).all(guild.id);
  let restored = 0;
  let skipped = 0;
  for (const row of rows) {
    const targetId = String(row.target_id);
    // Role overwrites and the bot's own overwrite remain managed by setup.js.
    if (guild.roles.cache.has(targetId) || targetId === String(guild.members.me?.id || '')) continue;
    const result = await restoreMemberOverwrites(guild, targetId);
    restored += result.restored;
    skipped += result.preserved;
  }
  if (restored) report?.applied.push(`Restored ${restored} legacy per-user channel overwrite(s). Staff access now follows role permissions automatically, so newly assigned Support/Moderator/Staff Manager members inherit the same access without individual channel grants.`);
  if (skipped) report?.warnings.push(`${skipped} legacy per-user overwrite(s) were preserved because they no longer matched EREBUS's recorded state. Review those individual overwrites if a member remains blocked.`);
  return { staffMembers: 0, applied: 0, restored, skipped, protectedAdmins: 0, roleBased: true };
}

module.exports = {
  norm,
  isInnerCircleRole,
  isOwnerRole,
  isStaffChatChannel,
  isMainCategory,
  isSupportCategory,
  isMainOrSupportCategory,
  isVoiceChatChannel,
  isStaffVoiceChannel,
  isReviewChannel,
  isTranscriptArchive,
  isPrivateChannel,
  activeTicketContext,
  memberProfile,
  policyForChannel,
  applyGuildMemberPolicies,
  restoreMemberOverwrites,
};
