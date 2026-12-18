'use strict';

/**
 * Settings and permission helpers used across the feature modules.
 * Authorization decisions are made by security/authz.js; this module keeps
 * the long-standing helper names so feature code reads the same as before.
 */
const { PermissionFlagsBits } = require('discord.js');
const settingsStore = require('../core/settings');
const authz = require('../security/authz');
const { UserError } = require('../core/errors');
const { memberRoleIds } = require('../utils/rolePolicy');

const LEVELS = Object.freeze({ user: 0, ...authz.TIERS });
const LEVEL_NAMES = authz.TIER_NAMES;

const settings = (guildId) => settingsStore.all(guildId);
const setting = (guildId, key, fallback = null) => settingsStore.get(guildId, key, fallback);
const setSetting = (guildId, key, value) => settingsStore.set(guildId, key, value);
const clearSetting = (guildId, key) => settingsStore.clear(guildId, key);

/** Bot owner (DISCORD_OWNER_IDS or the application owner/team). */
function isOwner(userId) {
  return authz.isBotOwner(userId);
}

function adminRoles(guildId) {
  return authz.roleIds(guildId, 'admin');
}

/** Every role with a staff-capable tier (staff, moderator, manager, admin). */
function staffRoles(guildId) {
  const ids = ['staff', 'moderator', 'manager', 'admin'].flatMap((tier) => authz.roleIds(guildId, tier));
  return [...new Set(ids)];
}

const archiveRoleIds = (guildId) => authz.archiveRoleIds(guildId);
const canReadTicketArchive = (member, guild) => authz.canReadTicketArchive(member, guild);
const levelOf = (member, guild = null) => authz.levelOf(member, guild || member?.guild || null);

function requireLevel(member, level, hint, guild = null) {
  authz.requireTier(member, guild || member?.guild || null, level || 'staff', hint);
}

function requireGuild(interaction) {
  if (!interaction.guild) throw new UserError('That only works inside the server.');
}

function requireBotPerm(channel, perms, label) {
  const me = channel?.guild?.members?.me;
  if (!me) throw new UserError('EREBUS could not read its own permissions yet. Try again in a moment.');
  const list = Array.isArray(perms) ? perms : [perms];
  const missing = list.filter((perm) => !channel.permissionsFor(me)?.has(perm));
  if (missing.length) {
    throw new UserError(`EREBUS needs ${label || missing.join(', ')} in <#${channel.id}> before it can do that.`);
  }
}

function memberHighestRolePosition(member, guild) {
  if (member?.roles?.highest?.position !== undefined) return member.roles.highest.position;
  const ids = new Set(memberRoleIds(member));
  return [...(guild?.roles?.cache?.values?.() || [])]
    .filter((role) => ids.has(String(role.id)))
    .reduce((highest, role) => Math.max(highest, Number(role.position) || 0), 0);
}

function requireHierarchy(interaction, target) {
  if (!target) throw new UserError('That member could not be found.');
  if (target.id === interaction.guild.ownerId) throw new UserError('The server owner cannot be acted on.');
  if (target.id === interaction.user.id) throw new UserError('You cannot target yourself.');
  const me = interaction.guild.members.me;
  if (target.id === me?.id) throw new UserError('EREBUS will not act on itself.');
  const actor = authz.resolve(interaction.member, interaction.guild);
  const actorHighest = memberHighestRolePosition(interaction.member, interaction.guild);
  if (!actor.botOwner && !actor.serverOwner && actorHighest <= target.roles.highest.position) {
    throw new UserError('That member is equal to or above you in the role hierarchy.');
  }
  if (!me || me.roles.highest.position <= target.roles.highest.position) {
    throw new UserError('That member is above EREBUS in the role hierarchy, so EREBUS cannot act on them. Move the EREBUS role higher.');
  }
}

function canManageRole(guild, roleId) {
  const role = guild.roles.cache.get(String(roleId));
  if (!role || role.managed || role.id === guild.id) return false;
  if (role.permissions.has(PermissionFlagsBits.Administrator)) return false;
  const me = guild.members.me;
  return Boolean(me && me.roles.highest.position > role.position);
}

module.exports = {
  LEVELS,
  LEVEL_NAMES,
  UserError,
  settings,
  setting,
  setSetting,
  clearSetting,
  isOwner,
  staffRoles,
  adminRoles,
  archiveRoleIds,
  canReadTicketArchive,
  levelOf,
  requireLevel,
  requireGuild,
  requireBotPerm,
  requireHierarchy,
  memberRoleIds,
  memberHighestRolePosition,
  canManageRole,
};
