'use strict';

/**
 * Temporary roles: give a role that EREBUS removes automatically later.
 *
 * Grants are rows in temp_roles (one active row per member and role; giving
 * the same role again extends it). One scheduled job always points at the
 * next expiry, so removal is on time and survives restarts. Each grant ends
 * as `expired`, `removed` (taken away early) or `failed` (with the reason),
 * and every change is in the audit log.
 *
 * Roles with moderation or administration permissions can only be granted
 * temporarily by an Administrator.
 */
const { PermissionFlagsBits } = require('discord.js');
const { defineModule } = require('../core/manifest');
const { db } = require('../db/connection');
const jobs = require('../core/jobs');
const authz = require('../security/authz');
const audit = require('../services/audit');
const logger = require('../core/logger');
const { UserError } = require('../core/errors');
const text = require('../ui/text');

const mod = defineModule('tempRoles', { description: 'Temporary roles' });

const MIN_MS = 10 * 60_000;
const MAX_MS = 365 * 86_400_000;
const NEXT_DUE = `SELECT MIN(expires_at) AS at FROM temp_roles WHERE status = 'active'`;

function active(guildId, userId = null) {
  return userId
    ? db().prepare(`SELECT * FROM temp_roles WHERE guild_id = ? AND user_id = ? AND status = 'active' ORDER BY expires_at`).all(String(guildId), String(userId))
    : db().prepare(`SELECT * FROM temp_roles WHERE guild_id = ? AND status = 'active' ORDER BY expires_at LIMIT 50`).all(String(guildId));
}

/** Point the single sweep job at the next expiry (or remove it when nothing is due). */
function scheduleSweep() {
  const next = db().prepare(NEXT_DUE).get().at;
  jobs.cancel('temprole.sweep', {});
  if (next) jobs.schedule('temprole.sweep', Math.max(Date.now() + 5_000, Number(next)), {});
  return next || null;
}

function checkRole(interaction, role) {
  const guild = interaction.guild;
  if (!role || role.id === guild.id) throw new UserError('Choose a real role.');
  if (role.managed) throw new UserError('That role is managed by an integration.');
  const me = guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) throw new UserError('EREBUS needs the Manage Roles permission.');
  if (me.roles.highest.position <= role.position) throw new UserError(`<@&${role.id}> is not below EREBUS’s highest role.`);
  const actor = authz.resolve(interaction.member, guild);
  if (!actor.botOwner && !actor.serverOwner && (interaction.member.roles?.highest?.position ?? 0) <= role.position) {
    throw new UserError(`<@&${role.id}> is not below your highest role.`);
  }
  if (require('./security').dangerousPermissionsOf(role).length) {
    authz.requireTier(interaction.member, guild, 'admin', `<@&${role.id}> has moderation or administration permissions, so granting it needs the Administrator tier.`);
  }
}

async function grant(interaction, { member, role, durationMs, reason }) {
  if (!durationMs || durationMs < MIN_MS) throw new UserError('Temporary roles last at least 10 minutes.');
  if (durationMs > MAX_MS) throw new UserError('Temporary roles last at most 365 days.');
  checkRole(interaction, role);
  const guild = interaction.guild;
  const now = Date.now();
  const expiresAt = now + durationMs;
  const existing = db().prepare(`SELECT * FROM temp_roles WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'active'`).get(guild.id, member.id, role.id);
  const hadRole = member.roles.cache.has(role.id);
  if (hadRole && !existing) throw new UserError(`${text.escape(member.user.tag)} already has <@&${role.id}> permanently. Remove it first if it should expire.`);
  if (!hadRole) await member.roles.add(role, `Temporary role until ${new Date(expiresAt).toISOString()} (by ${interaction.user.id})`);
  if (existing) {
    db().prepare('UPDATE temp_roles SET expires_at = ?, reason = ?, granted_by = ? WHERE id = ?').run(expiresAt, reason || existing.reason, interaction.user.id, existing.id);
  } else {
    db().prepare(`INSERT INTO temp_roles (guild_id, user_id, role_id, granted_by, reason, expires_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`)
      .run(guild.id, member.id, role.id, interaction.user.id, reason || null, expiresAt, now);
  }
  audit.record({ guildId: guild.id, kind: existing ? 'temprole.extend' : 'temprole.grant', actorId: interaction.user.id, targetId: member.id, detail: { roleId: role.id, expiresAt, reason: reason || null } });
  scheduleSweep();
  return { expiresAt, extended: Boolean(existing) };
}

async function revoke(interaction, { member, role }) {
  const guild = interaction.guild;
  const row = db().prepare(`SELECT * FROM temp_roles WHERE guild_id = ? AND user_id = ? AND role_id = ? AND status = 'active'`).get(guild.id, member.id, role.id);
  if (!row) throw new UserError(`${text.escape(member.user.tag)} has no temporary <@&${role.id}>.`);
  checkRole(interaction, role);
  if (member.roles.cache.has(role.id)) await member.roles.remove(role, `Temporary role removed early by ${interaction.user.id}`);
  db().prepare(`UPDATE temp_roles SET status = 'removed', removed_at = ? WHERE id = ?`).run(Date.now(), row.id);
  audit.record({ guildId: guild.id, kind: 'temprole.revoke', actorId: interaction.user.id, targetId: member.id, detail: { roleId: role.id } });
  scheduleSweep();
}

/** Remove every due role. Each row ends expired or failed; nothing is retried silently. */
async function sweep(client, now = Date.now()) {
  const due = db().prepare(`SELECT * FROM temp_roles WHERE status = 'active' AND expires_at <= ? ORDER BY expires_at LIMIT 100`).all(now);
  let expired = 0;
  for (const row of due) {
    let status = 'expired';
    let error = null;
    try {
      const guild = client.guilds.cache.get(String(row.guild_id)) || await client.guilds.fetch(String(row.guild_id)).catch(() => null);
      if (!guild) throw new Error('EREBUS is no longer in that server');
      const member = await guild.members.fetch(String(row.user_id)).catch(() => null);
      if (member?.roles.cache.has(String(row.role_id))) await member.roles.remove(String(row.role_id), 'Temporary role expired');
    } catch (err) {
      status = 'failed';
      error = String(err?.message || err).slice(0, 200);
      logger.warn(`Temporary role ${row.id} could not be removed`, err);
    }
    db().prepare('UPDATE temp_roles SET status = ?, removed_at = ?, error = ? WHERE id = ?').run(status, Date.now(), error, row.id);
    audit.record({ guildId: row.guild_id, kind: `temprole.${status}`, targetId: row.user_id, detail: { roleId: row.role_id, error } });
    if (status === 'expired') expired += 1;
  }
  return { due: due.length, expired };
}

mod.job('temprole.sweep', async (_payload, { client }) => {
  try {
    await sweep(client);
  } finally {
    scheduleSweep();
  }
});

mod.onReady(async () => {
  scheduleSweep();
}, { label: 'tempRoles:resume', order: 60 });

module.exports = { active, grant, revoke, sweep, scheduleSweep, MIN_MS, MAX_MS, manifest: mod.manifest };
