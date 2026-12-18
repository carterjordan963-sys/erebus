'use strict';

const OMIT_SETTING_KEY = /(?:token|secret|password|credential|webhook)/i;

function normalizeName(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function safeSettings(rows = []) {
  return rows
    .filter((row) => row && typeof row.key === 'string' && !OMIT_SETTING_KEY.test(row.key))
    .map((row) => ({ key: row.key, value: row.value }));
}

function buildSnapshot(guild, settingRows = []) {
  const roles = [...guild.roles.cache.values()]
    .filter((role) => role.id !== guild.id && !role.managed)
    .map((role) => ({
      id: role.id,
      name: role.name,
      color: role.color,
      hoist: Boolean(role.hoist),
      mentionable: Boolean(role.mentionable),
      position: Number(role.position) || 0,
      permissions: String(role.permissions?.bitfield ?? role.permissions ?? '0'),
    }))
    .sort((a, b) => a.position - b.position);

  const channels = [...guild.channels.cache.values()]
    .filter((channel) => !channel.isThread?.())
    .map((channel) => {
      const overwrites = channel.permissionOverwrites?.cache
        ? [...channel.permissionOverwrites.cache.values()]
            .filter((overwrite) => overwrite.type === 0 || overwrite.type === 'role')
            .map((overwrite) => ({
              id: overwrite.id,
              type: 0,
              allow: String(overwrite.allow?.bitfield ?? overwrite.allow ?? '0'),
              deny: String(overwrite.deny?.bitfield ?? overwrite.deny ?? '0'),
            }))
        : [];
      return {
        id: channel.id,
        name: channel.name,
        type: channel.type,
        parentId: channel.parentId || null,
        position: Number(channel.rawPosition ?? channel.position) || 0,
        topic: typeof channel.topic === 'string' ? channel.topic : null,
        nsfw: Boolean(channel.nsfw),
        rateLimitPerUser: Number(channel.rateLimitPerUser) || 0,
        bitrate: Number(channel.bitrate) || null,
        userLimit: Number(channel.userLimit) || 0,
        overwrites,
      };
    })
    .sort((a, b) => {
      const ac = a.type === 4 ? 0 : 1;
      const bc = b.type === 4 ? 0 : 1;
      return ac - bc || a.position - b.position;
    });

  return {
    version: 1,
    guildId: guild.id,
    guildName: guild.name,
    createdAt: Date.now(),
    roles,
    channels,
    settings: safeSettings(settingRows),
  };
}

/**
 * Match by stable Discord ID first, then by name/type for resources that were
 * recreated since the snapshot. The planner never proposes mutating or deleting
 * an existing item; it only returns candidates that are genuinely absent.
 */
function buildRestorePlan(snapshot, current) {
  if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.roles) || !Array.isArray(snapshot.channels)) {
    throw new TypeError('This backup is invalid or uses an unsupported format.');
  }
  const currentRoles = Array.isArray(current.roles) ? current.roles : [];
  const currentChannels = Array.isArray(current.channels) ? current.channels : [];
  const roleById = new Map(currentRoles.map((role) => [String(role.id), role]));
  const roleNames = new Map();
  for (const role of currentRoles) {
    const key = normalizeName(role.name);
    if (!roleNames.has(key)) roleNames.set(key, []);
    roleNames.get(key).push(role);
  }

  const roleMap = new Map();
  const rolesToCreate = [];
  const matchedRoleIds = new Set();
  for (const saved of snapshot.roles) {
    const byId = roleById.get(String(saved.id));
    const byName = (roleNames.get(normalizeName(saved.name)) || []).find((role) => !matchedRoleIds.has(String(role.id)) && !role.managed);
    const existing = byId || byName;
    if (existing) {
      roleMap.set(String(saved.id), String(existing.id));
      matchedRoleIds.add(String(existing.id));
    } else {
      rolesToCreate.push(saved);
    }
  }

  const channelKeys = new Set(currentChannels.map((channel) => `${channel.type}:${normalizeName(channel.name)}`));
  const channelIds = new Set(currentChannels.map((channel) => String(channel.id)));
  const channelsToCreate = [];
  const channelMap = new Map();
  const matchedChannelIds = new Set();
  for (const saved of snapshot.channels) {
    const key = `${saved.type}:${normalizeName(saved.name)}`;
    const exactId = channelIds.has(String(saved.id));
    const named = currentChannels.find((channel) => !matchedChannelIds.has(String(channel.id)) && channel.type === saved.type && normalizeName(channel.name) === normalizeName(saved.name));
    if (exactId || named) {
      const existing = exactId ? currentChannels.find((channel) => String(channel.id) === String(saved.id)) : named;
      if (existing) {
        matchedChannelIds.add(String(existing.id));
        channelMap.set(String(saved.id), String(existing.id));
      }
    } else if (!channelKeys.has(key)) {
      channelsToCreate.push(saved);
    }
  }

  const currentSettingKeys = new Set((current.settings || []).map((row) => String(row.key)));
  const settingsToRestore = safeSettings(snapshot.settings).filter((row) => !currentSettingKeys.has(row.key));

  const supportedTypes = new Set([0, 2, 4, 5, 13, 15]);
  const unsupportedChannels = channelsToCreate.filter((channel) => !supportedTypes.has(channel.type));
  const supportedChannels = channelsToCreate.filter((channel) => supportedTypes.has(channel.type));

  return {
    rolesToCreate,
    roleMap: Object.fromEntries(roleMap),
    channelMap: Object.fromEntries(channelMap),
    channelsToCreate: supportedChannels,
    unsupportedChannels,
    settingsToRestore,
    existingRoleCount: snapshot.roles.length - rolesToCreate.length,
    existingChannelCount: snapshot.channels.length - channelsToCreate.length,
  };
}

module.exports = { buildSnapshot, buildRestorePlan, safeSettings, normalizeName };
