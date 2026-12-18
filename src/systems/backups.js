'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('backups');

const crypto = require('node:crypto');
const { PermissionFlagsBits } = require('discord.js');
const { db } = require('../db/connection');
const { buildSnapshot, buildRestorePlan } = require('../services/backupModel');
const { UserError } = require('../services/permissions');
const audit = require('../services/audit');
const logger = require('../core/logger');
const { parse: parseJson } = require('../utils/safeJson');

const DANGEROUS_PERMISSION_NAMES = [
  'Administrator',
  'ManageGuild',
  'ManageRoles',
  'ManageChannels',
  'ManageWebhooks',
  'BanMembers',
  'KickMembers',
  'ModerateMembers',
  'MentionEveryone',
];
const DANGEROUS_MASK = DANGEROUS_PERMISSION_NAMES
  .map((name) => PermissionFlagsBits[name])
  .filter((value) => value !== undefined)
  .reduce((mask, bit) => mask | BigInt(bit), 0n);
const MAX_BACKUP_BYTES = 4 * 1024 * 1024;

function safeBits(value) {
  let bits = 0n;
  try {
    bits = BigInt(String(value || '0'));
  } catch {
    bits = 0n;
  }
  return (bits & ~DANGEROUS_MASK).toString();
}

function create(guild, actorId, name) {
  const settingRows = db().prepare('SELECT key, value FROM guild_settings WHERE guild_id = ?').all(guild.id);
  const snapshot = buildSnapshot(guild, settingRows);
  const payload = JSON.stringify(snapshot);
  const size = Buffer.byteLength(payload, 'utf8');
  if (size > MAX_BACKUP_BYTES) {
    throw new UserError(`This snapshot is ${Math.ceil(size / 1024)} KB. The safe per-backup limit is ${Math.ceil(MAX_BACKUP_BYTES / 1024)} KB.`);
  }
  const hash = crypto.createHash('sha256').update(payload).digest('hex');
  const result = db().prepare(
    `INSERT INTO guild_backups (guild_id, name, version, payload, sha256, role_count, channel_count, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(guild.id, String(name).trim().slice(0, 80), snapshot.version, payload, hash, snapshot.roles.length, snapshot.channels.length, actorId, Date.now());
  audit.record({
    guildId: guild.id,
    kind: 'backup.created',
    actorId,
    detail: { backupId: Number(result.lastInsertRowid), name: snapshot.guildName, roles: snapshot.roles.length, channels: snapshot.channels.length },
  });
  return get(guild.id, Number(result.lastInsertRowid));
}

function list(guildId, limit = 15) {
  return db().prepare(
    'SELECT id, name, version, role_count, channel_count, created_by, created_at FROM guild_backups WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?',
  ).all(guildId, Math.max(1, Math.min(50, Number(limit) || 15)));
}

function get(guildId, backupId) {
  const row = db().prepare('SELECT * FROM guild_backups WHERE guild_id = ? AND id = ?').get(guildId, backupId);
  if (!row) return null;
  const hash = crypto.createHash('sha256').update(row.payload).digest('hex');
  if (!/^[a-f0-9]{64}$/i.test(String(row.sha256 || '')) || !crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(row.sha256, 'hex'))) {
    throw new UserError('The backup checksum does not match. The stored snapshot may be corrupted; restore was blocked.');
  }
  let snapshot = parseJson(row.payload, null);
  if (!snapshot || typeof snapshot !== 'object') {
    throw new UserError('The backup data cannot be decoded. Restore was blocked.');
  }
  if (snapshot.version !== row.version || snapshot.guildId !== guildId) {
    throw new UserError('The backup metadata does not match this server. Restore was blocked.');
  }
  return { ...row, snapshot };
}

function currentState(guild) {
  const roles = [...guild.roles.cache.values()].map((role) => ({
    id: role.id,
    name: role.name,
    managed: Boolean(role.managed),
  }));
  const channels = [...guild.channels.cache.values()].filter((channel) => !channel.isThread?.()).map((channel) => ({
    id: channel.id,
    name: channel.name,
    type: channel.type,
  }));
  const settingsRows = db().prepare('SELECT key FROM guild_settings WHERE guild_id = ?').all(guild.id);
  return { roles, channels, settings: settingsRows };
}

function preview(guild, backupId) {
  const backup = get(guild.id, backupId);
  if (!backup) return null;
  const plan = buildRestorePlan(backup.snapshot, currentState(guild));
  return { backup, plan };
}

function overwriteOptions(saved, guild, roleMap) {
  const items = [];
  for (const overwrite of saved.overwrites || []) {
    const id = String(overwrite.id);
    const mapped = id === String(saved.guildId) || id === String(guild.id)
      ? guild.id
      : roleMap[id];
    if (!mapped) continue;
    items.push({
      id: mapped,
      type: 0,
      allow: safeBits(overwrite.allow),
      deny: String(overwrite.deny || '0'),
    });
  }
  return items;
}

function channelCreateOptions(saved, guild, roleMap, channelMap) {
  const options = {
    name: String(saved.name).slice(0, 100),
    type: saved.type,
    permissionOverwrites: overwriteOptions(saved, guild, roleMap),
    reason: 'EREBUS non-destructive backup restore',
  };
  if (saved.parentId && channelMap[saved.parentId]) options.parent = channelMap[saved.parentId];
  if ([0, 5, 15].includes(saved.type)) {
    if (saved.topic) options.topic = String(saved.topic).slice(0, 1024);
    options.nsfw = Boolean(saved.nsfw);
    options.rateLimitPerUser = Math.max(0, Math.min(21600, Number(saved.rateLimitPerUser) || 0));
  }
  if ([2, 13].includes(saved.type)) {
    options.userLimit = Math.max(0, Math.min(99, Number(saved.userLimit) || 0));
    if (Number.isFinite(Number(saved.bitrate)) && Number(saved.bitrate) > 0) options.bitrate = Number(saved.bitrate);
  }
  return options;
}

/**
 * Restore is intentionally additive. Existing roles/channels and live settings
 * are never edited, moved, renamed, deleted or overwritten by this operation.
 */
async function restore(guild, backupId, actorId) {
  const reviewed = preview(guild, backupId);
  if (!reviewed) return null;
  const { backup, plan } = reviewed;
  const me = guild.members.me;
  const results = { rolesCreated: [], channelsCreated: [], settingsAdded: [], unsupported: [], errors: [] };
  if (plan.rolesToCreate.length && !me?.permissions?.has(PermissionFlagsBits.ManageRoles)) {
    throw new UserError('EREBUS needs Manage Roles to restore missing roles. No changes were made.');
  }
  if (plan.channelsToCreate.length && !me?.permissions?.has(PermissionFlagsBits.ManageChannels)) {
    throw new UserError('EREBUS needs Manage Channels to restore missing channels. No changes were made.');
  }

  const roleMap = { ...plan.roleMap };
  for (const saved of plan.rolesToCreate) {
    try {
      const role = await guild.roles.create({
        name: String(saved.name).slice(0, 100),
        color: Math.max(0, Math.min(0xffffff, Number(saved.color) || 0)),
        hoist: Boolean(saved.hoist),
        mentionable: Boolean(saved.mentionable),
        permissions: safeBits(saved.permissions),
        reason: 'EREBUS non-destructive backup restore (dangerous permissions stripped)',
      });
      roleMap[String(saved.id)] = role.id;
      results.rolesCreated.push({ name: role.name, id: role.id });
      // New roles are left at Discord's safe default position. Reordering them
      // to match a snapshot can shift existing live roles, so positions are
      // documented but never imposed by this non-destructive restore.
    } catch (error) {
      results.errors.push(`Role ${saved.name}: ${error.message}`);
    }
  }

  const channelMap = { ...plan.channelMap };
  const orderedChannels = [...plan.channelsToCreate].sort((a, b) => {
    const ac = a.type === 4 ? 0 : 1;
    const bc = b.type === 4 ? 0 : 1;
    return ac - bc || (Number(a.position) || 0) - (Number(b.position) || 0);
  });
  for (const saved of orderedChannels) {
    try {
      const options = channelCreateOptions(saved, guild, roleMap, channelMap);
      const channel = await guild.channels.create(options);
      channelMap[String(saved.id)] = channel.id;
      results.channelsCreated.push({ name: channel.name, id: channel.id, type: channel.type });
      // New channels stay at Discord's default new-channel position so an
      // existing channel's order or category membership is never rewritten.
    } catch (error) {
      results.errors.push(`Channel ${saved.name}: ${error.message}`);
    }
  }

  results.unsupported = plan.unsupportedChannels.map((channel) => `${channel.name} (type ${channel.type})`);
  const insertSetting = db().prepare(
    'INSERT OR IGNORE INTO guild_settings (guild_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
  );
  for (const row of plan.settingsToRestore) {
    try {
      JSON.parse(row.value);
      const result = insertSetting.run(guild.id, row.key, row.value, Date.now());
      if (Number(result.changes) > 0) results.settingsAdded.push(row.key);
    } catch (error) {
      results.errors.push(`Setting ${row.key} was skipped: ${error.message}`);
    }
  }

  const summary = {
    backupId: Number(backupId),
    rolesCreated: results.rolesCreated.length,
    channelsCreated: results.channelsCreated.length,
    settingsAdded: results.settingsAdded.length,
    unsupported: results.unsupported.length,
    errors: results.errors.length,
  };
  db().prepare(
    'INSERT INTO guild_backup_restores (backup_id, guild_id, actor_id, result, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(backup.id, guild.id, actorId, JSON.stringify({ summary, results }), Date.now());
  audit.record({ guildId: guild.id, kind: 'backup.restored', actorId, detail: summary });
  if (results.errors.length) logger.warn(`Backup ${backupId} restore completed with ${results.errors.length} issue(s) in guild ${guild.id}`);
  return { backup, results, summary };
}

function history(guildId, limit = 10) {
  return db().prepare(
    'SELECT * FROM guild_backup_restores WHERE guild_id = ? ORDER BY id DESC LIMIT ?',
  ).all(guildId, Math.max(1, Math.min(25, Number(limit) || 10)));
}

module.exports = { create, list, get, preview, restore, history, safeBits, DANGEROUS_PERMISSION_NAMES };

module.exports.manifest = mod.manifest;
