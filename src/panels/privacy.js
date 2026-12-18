'use strict';

/**
 * Privacy validation for staff-only and archive destinations.
 *
 * 5.x answered only "ready: false" and rejected any View Channel overwrite
 * that was not an archive role, including EREBUS's own managed role and the
 * owner's roles — so a correctly private archive was refused with no reason.
 * This validator reports every problem with an exact reason code and the
 * role or member responsible, and treats these as legitimate readers:
 *
 *   - EREBUS itself (its member and its managed integration role);
 *   - the server owner and roles mapped to the owner tier;
 *   - for 'archive': roles in ticket.archiveRoles and admin-tier roles;
 *   - for 'staff': every staff-capable role (staff … admin tiers).
 *
 * Roles with Discord's Administrator permission can always view private
 * channels; they are reported as a note, never as a failure.
 */
const { ChannelType, OverwriteType, PermissionFlagsBits } = require('discord.js');
const authz = require('../security/authz');
const settings = require('../core/settings');

const REASONS = Object.freeze({
  CHANNEL_MISSING: 'The saved channel no longer exists.',
  WRONG_CHANNEL_TYPE: 'The saved channel is not a text or announcement channel.',
  EVERYONE_CAN_VIEW: '@everyone can view this channel. Deny View Channel for @everyone.',
  MEMBER_ROLE_CAN_VIEW: 'The automatic Member role can view this channel. Remove its View Channel allow.',
  UNAUTHORIZED_ROLE_CAN_VIEW: 'A role that is not an allowed reader can view this channel.',
  UNAUTHORIZED_MEMBER_CAN_VIEW: 'A member-specific override lets someone who is not an allowed reader view this channel.',
  NO_READER_CAN_VIEW: 'No staff role can view this channel, so the team could not use it.',
  BOT_CANNOT_VIEW: 'EREBUS cannot view this channel.',
  BOT_CANNOT_SEND: 'EREBUS cannot send messages in this channel.',
  BOT_CANNOT_EMBED: 'EREBUS cannot embed links in this channel.',
  BOT_CANNOT_ATTACH: 'EREBUS cannot attach files in this channel.',
  BOT_NOT_READY: 'EREBUS could not read its own member in this server yet.',
});

const TEXT_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);

function isOwnRole(guild, role) {
  const botId = guild.members?.me?.id || guild.client?.user?.id;
  return Boolean(role?.managed && botId && String(role.tags?.botId || '') === String(botId));
}

function readerRoleIds(guild, purpose) {
  const ids = new Set(authz.roleIds(guild.id, 'owner'));
  if (purpose === 'archive') {
    for (const id of authz.archiveRoleIds(guild.id)) ids.add(String(id));
  } else {
    for (const tier of ['staff', 'moderator', 'manager', 'admin']) for (const id of authz.roleIds(guild.id, tier)) ids.add(String(id));
  }
  return ids;
}

function isReaderMember(guild, memberId, readers, purpose = 'staff') {
  const id = String(memberId);
  if (id === String(guild.ownerId) || id === String(guild.members?.me?.id)) return true;
  if (purpose === 'archive') {
    const explicitlyAllowed = settings.get(guild.id, 'ticket.archiveMembers', []);
    if (Array.isArray(explicitlyAllowed) && explicitlyAllowed.map(String).includes(id)) return true;
  }
  if (authz.isBotOwner(id)) return true;
  const member = guild.members?.cache?.get(id);
  if (!member) return false;
  return [...member.roles.cache.keys()].some((roleId) => readers.has(String(roleId)));
}

/**
 * Validate a destination. purpose: 'archive' (transcripts), 'staff' (staff
 * panels and review queues). requireFiles adds the Attach Files check.
 */
function validate(guild, channel, { purpose = 'staff', requireFiles = purpose === 'archive' } = {}) {
  const reasons = [];
  const notes = [];
  const add = (code, detail = null) => reasons.push({ code, message: REASONS[code], detail });
  if (!channel) {
    add('CHANNEL_MISSING');
    return { ok: false, ready: false, reasons, notes };
  }
  if (!TEXT_TYPES.has(channel.type)) add('WRONG_CHANNEL_TYPE');
  const me = guild.members?.me;
  if (!me) add('BOT_NOT_READY');
  const mine = me ? channel.permissionsFor(me) : null;
  if (me && !mine?.has(PermissionFlagsBits.ViewChannel)) add('BOT_CANNOT_VIEW');
  if (me && !mine?.has(PermissionFlagsBits.SendMessages)) add('BOT_CANNOT_SEND');
  if (me && purpose === 'archive' && !mine?.has(PermissionFlagsBits.EmbedLinks)) add('BOT_CANNOT_EMBED');
  if (me && requireFiles && !mine?.has(PermissionFlagsBits.AttachFiles)) add('BOT_CANNOT_ATTACH');

  if (channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) add('EVERYONE_CAN_VIEW');
  const memberRoleId = String(settings.get(guild.id, 'roles.member', '') || '');
  const memberRole = memberRoleId ? guild.roles.cache.get(memberRoleId) : null;
  if (memberRole && channel.permissionsFor(memberRole)?.has(PermissionFlagsBits.ViewChannel)
    && !channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) {
    add('MEMBER_ROLE_CAN_VIEW', `@${memberRole.name}`);
  }

  const readers = readerRoleIds(guild, purpose);
  let readerCanView = false;
  for (const overwrite of channel.permissionOverwrites?.cache?.values?.() || []) {
    const allowsView = overwrite.allow?.has?.(PermissionFlagsBits.ViewChannel);
    if (overwrite.type === OverwriteType.Role) {
      if (String(overwrite.id) === String(guild.id) || String(overwrite.id) === memberRoleId) continue;
      const role = guild.roles.cache.get(String(overwrite.id));
      if (!role) continue;
      if (readers.has(String(role.id))) {
        if (allowsView) readerCanView = true;
        continue;
      }
      if (isOwnRole(guild, role)) continue;
      if (allowsView) add('UNAUTHORIZED_ROLE_CAN_VIEW', `@${role.name}`);
    } else if (overwrite.type === OverwriteType.Member) {
      if (allowsView && !isReaderMember(guild, overwrite.id, readers, purpose)) {
        const member = guild.members?.cache?.get(String(overwrite.id));
        const label = member?.displayName || member?.user?.username || `member ID ${String(overwrite.id)}`;
        // Use plain text, never <@id>: diagnostic messages must not notify the
        // person whose explicit overwrite needs an owner decision.
        add('UNAUTHORIZED_MEMBER_CAN_VIEW', label);
      }
    }
  }

  if (purpose === 'staff' && readers.size && !readerCanView) {
    const viaRole = [...readers].some((id) => {
      const role = guild.roles.cache.get(id);
      return role && channel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel);
    });
    if (!viaRole) add('NO_READER_CAN_VIEW');
  }

  const adminRoles = [...guild.roles.cache.values()].filter((role) => role.id !== guild.id && !isOwnRole(guild, role)
    && !readers.has(String(role.id)) && role.permissions?.has?.(PermissionFlagsBits.Administrator));
  if (adminRoles.length) {
    notes.push(`Roles with Discord's Administrator permission can always view private channels: ${adminRoles.slice(0, 5).map((role) => `@${role.name}`).join(', ')}${adminRoles.length > 5 ? '…' : ''}.`);
  }
  return { ok: reasons.length === 0, ready: reasons.length === 0, reasons, notes };
}

/** Human-readable lines for a validation result. */
function describe(result) {
  if (result.ok || result.ready) return ['Private and ready.'];
  return result.reasons.map((reason) => `${reason.message}${reason.detail ? ` (${reason.detail})` : ''}`);
}

module.exports = { validate, describe, readerRoleIds, isOwnRole, REASONS };
