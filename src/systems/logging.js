'use strict';

/**
 * Server logs. Each event kind is mirrored to its configured destination
 * (`logging.<kind>`, falling back to `logging.default`) and every entry is
 * also kept in the audit trail. Destinations are validated before use and a
 * failing destination is reported in diagnostics instead of failing silently.
 *
 * Kinds: member.join, member.leave, member.roles, messages, moderation.ban,
 * channels, roles.
 */
const { Events, PermissionFlagsBits } = require('discord.js');
const { defineModule } = require('../core/manifest');
const audit = require('../services/audit');
const embeds = require('../services/embeds');
const settings = require('../core/settings');
const text = require('../ui/text');

const mod = defineModule('logging', { description: 'Server event logs' });

const KINDS = Object.freeze({
  'member.join': 'Members joining',
  'member.leave': 'Members leaving',
  'member.roles': 'Role and timeout changes',
  messages: 'Edited and deleted messages',
  'moderation.ban': 'Bans',
  channels: 'Channels',
  roles: 'Roles',
});

/** Problems per configured destination (missing channel, missing permission). */
function validateDestinations(guild) {
  const problems = [];
  const keys = ['default', ...Object.keys(KINDS)];
  for (const kind of keys) {
    const id = settings.get(guild.id, `logging.${kind}`, null);
    if (!id) continue;
    const channel = guild.channels.cache.get(String(id));
    if (!channel) {
      problems.push({ kind, channelId: id, problem: 'channel no longer exists' });
      continue;
    }
    const me = guild.members.me;
    const missing = ['ViewChannel', 'SendMessages', 'EmbedLinks'].filter((perm) => !channel.permissionsFor(me)?.has(perm));
    if (missing.length) problems.push({ kind, channelId: id, problem: `EREBUS needs ${missing.join(', ')}` });
    if (channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) {
      problems.push({ kind, channelId: id, problem: '@everyone can read this log channel' });
    }
  }
  return problems;
}

function enabled(guildId, kind) {
  return Boolean(settings.get(guildId, `logging.${kind}`, null) || settings.get(guildId, 'logging.default', null));
}

function emit(client, guildId, kind, embed, detail = {}) {
  return audit.emit(client, { guildId, kind, embed, ...detail });
}

mod.on(Events.GuildMemberAdd, (member) => {
  if (!enabled(member.guild.id, 'member.join')) return undefined;
  const created = member.user.createdTimestamp;
  return emit(member.client, member.guild.id, 'member.join', embeds.log({
    title: 'Member joined',
    fields: [
      { name: 'Member', value: `<@${member.id}> (${text.escape(member.user.tag)})`, inline: true },
      { name: 'Account created', value: text.relative(created), inline: true },
      ...(Date.now() - created < 7 * 86_400_000 ? [{ name: 'Note', value: 'New account (under 7 days old).' }] : []),
    ],
  }), { targetId: member.id });
}, { priority: 0, label: 'logging:member-join' });

mod.on(Events.GuildMemberRemove, (member) => {
  if (!member.guild) return undefined;
  return emit(member.client, member.guild.id, 'member.leave', embeds.log({
    title: 'Member left',
    fields: [
      { name: 'Member', value: `${text.escape(member.user?.tag || 'Unknown')} (${member.id})`, inline: true },
      { name: 'Joined', value: member.joinedTimestamp ? text.relative(member.joinedTimestamp) : 'unknown', inline: true },
    ],
  }), { targetId: member.id });
}, { label: 'logging:member-leave' });

mod.on(Events.GuildMemberUpdate, (before, after) => {
  const added = after.roles.cache.filter((role) => !before.roles.cache.has(role.id));
  const removed = before.roles.cache.filter((role) => !after.roles.cache.has(role.id));
  const timeoutChanged = before.communicationDisabledUntilTimestamp !== after.communicationDisabledUntilTimestamp;
  if (!added.size && !removed.size && !timeoutChanged) return undefined;
  const fields = [];
  if (added.size) fields.push({ name: 'Roles added', value: added.map((role) => `<@&${role.id}>`).join(' ') });
  if (removed.size) fields.push({ name: 'Roles removed', value: removed.map((role) => `<@&${role.id}>`).join(' ') });
  if (timeoutChanged) {
    fields.push({ name: 'Timeout', value: after.communicationDisabledUntilTimestamp ? `Until ${text.timestamp(after.communicationDisabledUntilTimestamp)}` : 'Removed' });
  }
  return audit.mirror(after.client, after.guild.id, 'member.roles', embeds.log({ title: 'Member updated', description: `<@${after.id}>`, fields }));
}, { label: 'logging:member-update' });

mod.on(Events.MessageDelete, (message) => {
  if (!message.guild || message.author?.bot || !settings.get(message.guild.id, 'logging.messages', null)) return undefined;
  return audit.mirror(message.client, message.guild.id, 'messages', embeds.log({
    title: 'Message deleted',
    description: message.content ? text.truncate(message.content, 1000) : '*No text content (or not cached)*',
    fields: [
      { name: 'Author', value: message.author ? `<@${message.author.id}>` : 'unknown', inline: true },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
    ],
  }));
}, { label: 'logging:message-delete' });

mod.on(Events.MessageUpdate, (before, after) => {
  if (!after.guild || after.author?.bot || before.content === after.content || !settings.get(after.guild.id, 'logging.messages', null)) return undefined;
  return audit.mirror(after.client, after.guild.id, 'messages', embeds.log({
    title: 'Message edited',
    fields: [
      { name: 'Author', value: after.author ? `<@${after.author.id}>` : 'unknown', inline: true },
      { name: 'Channel', value: `<#${after.channelId}>`, inline: true },
      { name: 'Before', value: before.partial ? '*Not cached*' : text.truncate(before.content || '—', 500) },
      { name: 'After', value: text.truncate(after.content || '—', 500) },
    ],
  }));
}, { label: 'logging:message-edit' });

mod.on(Events.GuildBanAdd, (ban) => audit.mirror(ban.client, ban.guild.id, 'moderation.ban',
  embeds.log({ title: 'Member banned', description: `<@${ban.user.id}> — ${text.escape(ban.user.tag)}` })), { label: 'logging:ban' });

mod.on(Events.ChannelCreate, (channel) => channel.guild
  && audit.mirror(channel.client, channel.guild.id, 'channels', embeds.log({ title: 'Channel created', description: `<#${channel.id}>` })),
{ label: 'logging:channel-create' });

mod.on(Events.ChannelDelete, (channel) => channel.guild
  && audit.mirror(channel.client, channel.guild.id, 'channels', embeds.log({ title: 'Channel deleted', description: `#${text.escape(channel.name)}` })),
{ label: 'logging:channel-delete' });

// 5.x sent role events to the "channels" destination; 6.0 uses "roles" and
// falls back to the channels destination so existing setups keep logging.
function roleDestination(guildId) {
  return settings.get(guildId, 'logging.roles', null) ? 'roles' : 'channels';
}

mod.on(Events.GuildRoleCreate, (role) => role.guild
  && audit.mirror(role.client, role.guild.id, roleDestination(role.guild.id), embeds.log({ title: 'Role created', description: `@${text.escape(role.name)}` })),
{ label: 'logging:role-create' });

mod.on(Events.GuildRoleDelete, (role) => role.guild
  && audit.mirror(role.client, role.guild.id, roleDestination(role.guild.id), embeds.log({ title: 'Role deleted', description: `@${text.escape(role.name)}` })),
{ label: 'logging:role-delete' });

mod.on(Events.GuildRoleUpdate, (before, after) => {
  if (!after.guild || require('./security').dangerousGain(before, after) === 0n) return undefined;
  return audit.mirror(after.client, after.guild.id, roleDestination(after.guild.id), embeds.log({
    title: 'Sensitive permissions added to a role',
    description: `@${text.escape(after.name)} gained moderation or administration permissions. Review the role and the audit log.`,
  }));
}, { label: 'logging:role-permissions' });

module.exports = { KINDS, validateDestinations, enabled, manifest: mod.manifest };
