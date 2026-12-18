'use strict';

/** Discord permission bit values are stable API constants. Keeping this audit
 * dependency-light makes it straightforward to test against guild snapshots. */
const { filterStaffRoleIds } = require('../utils/rolePolicy');

const DANGEROUS_PERMISSIONS = Object.freeze([
  ['Administrator', 1n << 3n],
  ['Manage Server', 1n << 5n],
  ['Manage Channels', 1n << 4n],
  ['Manage Roles', 1n << 28n],
  ['Manage Webhooks', 1n << 29n],
  ['Ban Members', 1n << 2n],
  ['Kick Members', 1n << 1n],
  ['Moderate Members', 1n << 40n],
  ['Mention Everyone', 1n << 17n],
]);

const BOT_PERMISSIONS = Object.freeze([
  ['View Channels', 1n << 10n],
  ['Send Messages', 1n << 11n],
  ['Embed Links', 1n << 14n],
  ['Attach Files', 1n << 15n],
  ['Read Message History', 1n << 16n],
  ['Manage Messages', 1n << 13n],
  ['Manage Channels', 1n << 4n],
  ['Manage Roles', 1n << 28n],
  ['View Audit Log', 1n << 7n],
  ['Moderate Members', 1n << 40n],
  ['Kick Members', 1n << 1n],
  ['Ban Members', 1n << 2n],
]);

function hasPermission(holder, bit) {
  try {
    return Boolean(holder?.has?.(bit));
  } catch {
    return false;
  }
}

function values(collection) {
  if (!collection) return [];
  if (typeof collection.values === 'function') return [...collection.values()];
  if (Array.isArray(collection)) return collection;
  return Object.values(collection);
}

function summarizeChannels(guild) {
  const channels = values(guild.channels?.cache).filter((channel) => !channel.isThread?.());
  const types = new Map();
  const byName = new Map();
  for (const channel of channels) {
    const type = String(channel.type ?? 'unknown');
    types.set(type, (types.get(type) || 0) + 1);
    const name = String(channel.name || '').trim().toLowerCase();
    if (!name) continue;
    const key = `${type}:${name}`;
    byName.set(key, [...(byName.get(key) || []), channel]);
  }
  const duplicates = [...byName.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({ name: group[0].name, ids: group.map((channel) => channel.id), type: group[0].type }));
  return { total: channels.length, types: Object.fromEntries(types), duplicates };
}

function auditRoles(guild) {
  const roles = values(guild.roles?.cache);
  const dangerous = roles
    .filter((role) => role.id !== guild.id && !role.managed)
    .map((role) => ({
      id: role.id,
      name: role.name,
      position: role.position,
      permissions: DANGEROUS_PERMISSIONS
        .filter(([, bit]) => hasPermission(role.permissions, bit))
        .map(([label]) => label),
    }))
    .filter((role) => role.permissions.length)
    .sort((a, b) => b.position - a.position);

  const byName = new Map();
  for (const role of roles) {
    if (role.id === guild.id || role.managed) continue;
    const key = String(role.name || '').trim().toLowerCase();
    if (!key) continue;
    byName.set(key, [...(byName.get(key) || []), role]);
  }
  const duplicates = [...byName.values()]
    .filter((group) => group.length > 1)
    .map((group) => ({ name: group[0].name, ids: group.map((role) => role.id) }));

  return { total: roles.length, dangerous, duplicates };
}

function auditBotPermissions(guild) {
  const me = guild.members?.me;
  if (!me) return { available: false, missing: BOT_PERMISSIONS.map(([name]) => name) };
  const permissions = me.permissions;
  const missing = BOT_PERMISSIONS
    .filter(([, bit]) => !hasPermission(permissions, bit))
    .map(([name]) => name);
  return { available: true, missing };
}

function auditGuild(guild, options = {}) {
  if (!guild?.id) throw new TypeError('A guild snapshot is required.');
  const channels = summarizeChannels(guild);
  const roles = auditRoles(guild);
  const botPermissions = auditBotPermissions(guild);
  const configured = options.config || {};
  const enabled = options.enabled || {};
  const panelKeys = options.panelKeys || [];
  const availableChannels = new Set(values(guild.channels?.cache).map((channel) => String(channel.id)));
  const availableRoles = new Set(values(guild.roles?.cache).map((role) => String(role.id)));
  const recommendations = [];
  const invalidBindings = [];

  for (const key of panelKeys) {
    if (enabled[key] === false) continue;
    const channelId = configured[`channels.${key}`];
    if (!channelId) {
      recommendations.push({ key: `channels.${key}`, kind: 'panel', message: `Choose an existing destination for the ${key} panel.` });
    } else if (!availableChannels.has(String(channelId))) {
      invalidBindings.push({ key: `channels.${key}`, id: String(channelId) });
      recommendations.push({ key: `channels.${key}`, kind: 'binding', message: `The configured ${key} channel no longer exists.` });
    }
  }

  const staff = filterStaffRoleIds(configured['staff.roles'], guild.id, configured['roles.member']);
  const invalidStaffRoles = staff.filter((id) => !availableRoles.has(id));
  if (!staff.length) recommendations.push({ key: 'staff.roles', kind: 'staff', message: 'Assign at least one staff role for staff-only workflows.' });
  if (invalidStaffRoles.length) recommendations.push({ key: 'staff.roles', kind: 'role', message: `${invalidStaffRoles.length} configured staff role(s) no longer exist.` });



  const ticketsConfigured = Boolean(configured['channels.support'] || configured['channels.ticketCategory'] || enabled.tickets === true);
  if (ticketsConfigured && configured['channels.ticketCategory'] && !availableChannels.has(String(configured['channels.ticketCategory']))) {
    recommendations.push({ key: 'channels.ticketCategory', kind: 'category', message: 'The configured ticket category no longer exists.' });
  } else if (ticketsConfigured && !configured['channels.ticketCategory']) {
    recommendations.push({ key: 'channels.ticketCategory', kind: 'category', message: 'Choose an existing category for private ticket channels.' });
  }

  return {
    guildId: String(guild.id),
    channels,
    roles,
    botPermissions,
    recommendations,
    invalidBindings,
    generatedAt: Date.now(),
  };
}

function permissionMatrix(guild, staffRoleIds = []) {
  const staff = new Set(staffRoleIds.map(String));
  const roleRows = values(guild.roles?.cache)
    .filter((role) => role.id !== guild.id && !role.managed)
    .sort((a, b) => b.position - a.position)
    .map((role) => ({
      id: role.id,
      name: role.name,
      level: staff.has(String(role.id)) ? 'Staff' : 'Member',
      permissions: DANGEROUS_PERMISSIONS
        .filter(([, bit]) => hasPermission(role.permissions, bit))
        .map(([name]) => name),
    }));
  return {
    levels: [
      { level: 'Owner', grant: 'Server owner and configured bot owners' },
      { level: 'Administrator', grant: 'Members with Discord Administrator' },
      { level: 'Staff', grant: 'Members holding a configured staff role' },
      { level: 'Member', grant: 'All other members' },
    ],
    roles: roleRows,
  };
}

module.exports = {
  DANGEROUS_PERMISSIONS,
  BOT_PERMISSIONS,
  summarizeChannels,
  auditRoles,
  auditBotPermissions,
  auditGuild,
  permissionMatrix,
};
