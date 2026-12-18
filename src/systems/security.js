'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('security');

const { AuditLogEvent, PermissionFlagsBits } = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const logger = require('../core/logger');
const { setting, setSetting, isOwner, canManageRole, UserError } = require('../services/permissions');

/**
 * Security engine: raid detection, destructive-action detection and panic mode.
 *
 * Detection state is kept in memory because it only describes the last minute of
 * traffic; anything that must survive a restart (incidents, panic state, the
 * channels panic changed) is written to the database. The owner is never acted
 * on, and nothing here ever deletes a channel or role.
 */
const DEFAULTS = {
  antiraid: 1,
  raid_threshold: 8,
  raid_window_ms: 60_000,
  raid_action: 'alert',
  antinuke: 1,
  nuke_threshold: 5,
  nuke_window_ms: 60_000,
  quarantine_role: null,
  panic: 0,
};

const joins = new Map();
const destructive = new Map();
const lastRaid = new Map();
const lastNuke = new Map();

function config(guildId) {
  const row = db().prepare('SELECT * FROM security_config WHERE guild_id = ?').get(guildId);
  return row ? { ...DEFAULTS, ...row } : { ...DEFAULTS, guild_id: guildId };
}

function save(guildId, patch) {
  const next = { ...config(guildId), ...patch };
  db()
    .prepare(
      `INSERT INTO security_config
         (guild_id, antiraid, raid_threshold, raid_window_ms, raid_action, antinuke, nuke_threshold, nuke_window_ms, quarantine_role, panic, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id) DO UPDATE SET
         antiraid = excluded.antiraid,
         raid_threshold = excluded.raid_threshold,
         raid_window_ms = excluded.raid_window_ms,
         raid_action = excluded.raid_action,
         antinuke = excluded.antinuke,
         nuke_threshold = excluded.nuke_threshold,
         nuke_window_ms = excluded.nuke_window_ms,
         quarantine_role = excluded.quarantine_role,
         panic = excluded.panic,
         updated_at = excluded.updated_at`,
    )
    .run(
      guildId,
      next.antiraid ? 1 : 0,
      Number(next.raid_threshold),
      Number(next.raid_window_ms),
      next.raid_action,
      next.antinuke ? 1 : 0,
      Number(next.nuke_threshold),
      Number(next.nuke_window_ms),
      next.quarantine_role || null,
      next.panic ? 1 : 0,
      Date.now(),
    );
  return next;
}

function incident(guildId, { kind, severity = 'medium', actorId = null, action = null, detail = {} }) {
  const result = db()
    .prepare(
      `INSERT INTO security_incidents (guild_id, kind, severity, actor_id, action, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(guildId, kind, severity, actorId, action, JSON.stringify(detail), Date.now());
  return Number(result.lastInsertRowid);
}

function recentIncidents(guildId, limit = 10) {
  return db()
    .prepare('SELECT * FROM security_incidents WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
    .all(guildId, limit);
}

async function alert(client, guildId, embed) {
  try {
    await require('../services/audit').emit(client, { guildId, kind: 'security', embed });
  } catch (error) {
    logger.warn('Security alert failed', error);
  }
}

function raidEmbed(guild, count, windowMs) {
  return embeds.compose({
    kind: 'error',
    section: 'SECURITY',
    title: 'POSSIBLE RAID',
    description: `**${count}** members joined within ${Math.round(windowMs / 1000)} seconds.`,
    fields: [
      { name: 'Server', value: guild.name, inline: true },
      { name: 'Members', value: String(guild.memberCount ?? '—'), inline: true },
      { name: 'Next step', value: 'Review the newest accounts. `/security status` shows the incident record.' },
    ],
    timestamp: true,
  });
}

/** Quarantine strips only elevated, bot-manageable roles and preserves safe member roles. */
async function quarantine(member, guild, roleId) {
  if (!member || !guild || member.id === guild.ownerId || member.id === guild.client?.user?.id || isOwner(member.id) || isTrusted(guild.id, member.id)) return false;
  const me = guild.members?.me;
  const quarantineRole = roleId ? guild.roles.cache.get(String(roleId)) : null;
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles) || !quarantineRole || quarantineRole.managed || quarantineRole.id === guild.id) return false;
  if (quarantineRole.permissions.any([
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageWebhooks,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.ModerateMembers,
  ])) return false;
  if (me.roles.highest.position <= quarantineRole.position || !member.manageable) return false;

  const dangerousPermissions = [
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageWebhooks,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.ModerateMembers,
    PermissionFlagsBits.MentionEveryone,
  ];
  const dangerousRoles = member.roles.cache.filter((role) =>
    role.id !== guild.id &&
    role.id !== quarantineRole.id &&
    !role.managed &&
    role.position < me.roles.highest.position &&
    role.permissions.any(dangerousPermissions),
  );

  try {
    if (dangerousRoles.size) await member.roles.remove(dangerousRoles, 'EREBUS security quarantine: remove elevated permissions');
    if (!member.roles.cache.has(quarantineRole.id)) await member.roles.add(quarantineRole, 'EREBUS security quarantine');
    return true;
  } catch (error) {
    logger.warn(`Quarantine could not fully contain ${member.id} in guild ${guild.id}`, error);
    return false;
  }
}

async function onMemberJoin(member) {
  const guild = member.guild;
  const cfg = config(guild.id);
  if (!cfg.antiraid || !setting(guild.id, 'modules.security', true)) return;

  const now = Date.now();
  const list = (joins.get(guild.id) || []).filter((entry) => now - entry.at < cfg.raid_window_ms);
  list.push({ at: now, userId: member.id });
  joins.set(guild.id, list);
  if (list.length < cfg.raid_threshold) return;

  const last = lastRaid.get(guild.id) || 0;
  if (now - last < cfg.raid_window_ms) return;
  lastRaid.set(guild.id, now);

  const id = incident(guild.id, {
    kind: 'raid',
    severity: 'high',
    detail: { joins: list.length, windowMs: cfg.raid_window_ms, users: list.map((entry) => entry.userId) },
  });

  let acted = 0;
  if (cfg.raid_action === 'quarantine' && cfg.quarantine_role) {
    for (const entry of list) {
      const joinedMember = guild.members.cache.get(entry.userId) || await guild.members.fetch(entry.userId).catch(() => null);
      if (joinedMember && await quarantine(joinedMember, guild, cfg.quarantine_role)) acted += 1;
    }
  }

  await alert(member.client, guild.id, raidEmbed(guild, list.length, cfg.raid_window_ms));
  logger.warn(`Raid signal in ${guild.name}: ${list.length} joins (incident #${id})${acted ? `, quarantined ${acted} identified account(s)` : ''}`);
}

async function executor(guild, type, targetId) {
  const logs = await guild.fetchAuditLogs({ type, limit: 8 }).catch(() => null);
  if (!logs) return null;
  const entry = logs.entries.find(
    (item) => Date.now() - item.createdTimestamp < 20_000 && (!targetId || String(item.target?.id) === String(targetId)),
  );
  return entry?.executor || null;
}

/**
 * Wrap a destructive gateway event. The audit log is the only trustworthy source
 * of *who* did it; if it is unavailable the event is recorded without an actor.
 */
async function inspect(guild, { type, label, targetId, targetName }) {
  if (!setting(guild.id, 'modules.security', true)) return { skipped: 'module-disabled' };
  const cfg = config(guild.id);
  if (!cfg.antinuke) return { skipped: 'anti-nuke-disabled' };

  const actor = await executor(guild, type, targetId);
  // Never aggregate unrelated, unattributed events into a fake "unknown" actor.
  // In particular, never quarantine anyone when audit-log attribution failed.
  if (!actor) {
    logger.warn(`Anti-nuke could not attribute "${label}" in ${guild.name}; no automatic action taken.`);
    return { skipped: 'unattributed' };
  }
  if (actor.id === guild.client.user.id || isOwner(actor.id) || actor.id === guild.ownerId) return { skipped: 'trusted-actor' };
  if (isTrusted(guild.id, actor.id)) return { skipped: 'trusted-user' };

  const key = `${guild.id}:${actor.id}`;
  const now = Date.now();
  for (const [mapKey, entries] of destructive) {
    const active = entries.filter((item) => now - item.at < cfg.nuke_window_ms);
    if (active.length) destructive.set(mapKey, active);
    else destructive.delete(mapKey);
  }
  for (const [mapKey, at] of lastNuke) if (now - at > cfg.nuke_window_ms * 2) lastNuke.delete(mapKey);

  const list = (destructive.get(key) || []).filter((item) => now - item.at < cfg.nuke_window_ms);
  list.push({ at: now, label: String(label || 'destructive action').slice(0, 80), targetName: String(targetName || 'unknown').slice(0, 100) });
  destructive.set(key, list);
  if (list.length < cfg.nuke_threshold) return { count: list.length, threshold: cfg.nuke_threshold };

  const last = lastNuke.get(key) || 0;
  if (now - last < cfg.nuke_window_ms) return { throttled: true, count: list.length };
  lastNuke.set(key, now);
  // Start a fresh window after each alert; otherwise every later action would
  // generate another incident while the original threshold remained exceeded.
  destructive.set(key, []);

  const id = incident(guild.id, {
    kind: 'nuke',
    severity: 'critical',
    actorId: actor.id,
    action: cfg.quarantine_role ? 'quarantine' : 'alert',
    detail: { actions: list.map((item) => item.label), targets: list.map((item) => item.targetName), windowMs: cfg.nuke_window_ms },
  });

  const member = await guild.members.fetch(actor.id).catch(() => null);
  const contained = member && cfg.quarantine_role ? await quarantine(member, guild, cfg.quarantine_role) : false;

  await alert(
    guild.client,
    guild.id,
    embeds.compose({
      kind: 'error',
      section: 'SECURITY',
      title: 'DESTRUCTIVE ACTIVITY',
      description: `${list.length} destructive actions in ${Math.round(cfg.nuke_window_ms / 1000)} seconds.`,
      fields: [
        { name: 'Account', value: `<@${actor.id}>`, inline: true },
        { name: 'Contained', value: contained ? 'Elevated roles removed and quarantine applied' : 'Alert only — automatic containment was not confirmed', inline: true },
        { name: 'Actions', value: list.map((item) => item.label).join(', ') },
      ],
      timestamp: true,
    }),
  );
  logger.warn(`Anti-nuke triggered in ${guild.name} by ${actor.tag} (incident #${id})`);
  return { incidentId: id, contained };
}

async function panicOn(guild, actorId) {
  const me = guild.members?.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    throw new UserError('EREBUS needs Manage Channels before it can safely activate panic mode.');
  }
  const cfg = save(guild.id, { panic: 1 });
  const everyone = guild.roles.everyone;
  let changed = 0;
  let failed = 0;

  for (const channel of guild.channels.cache.values()) {
    if (!channel?.isTextBased?.() || channel.isThread?.() || !channel.permissionOverwrites?.edit) continue;
    if (!channel.permissionsFor(everyone)?.has(PermissionFlagsBits.SendMessages)) continue;
    const overwrite = channel.permissionOverwrites.cache.get(everyone.id);
    db()
      .prepare(
        `INSERT INTO lockdown_channels (guild_id, channel_id, previous, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (guild_id, channel_id) DO NOTHING`,
      )
      .run(
        guild.id,
        channel.id,
        JSON.stringify({ allow: String(overwrite?.allow.bitfield ?? 0), deny: String(overwrite?.deny.bitfield ?? 0) }),
        Date.now(),
      );
    try {
      await channel.permissionOverwrites.edit(everyone, { SendMessages: false }, { reason: `Panic mode by ${actorId}` });
      changed += 1;
    } catch (error) {
      failed += 1;
      logger.warn(`Panic mode could not lock #${channel.name} in ${guild.id}`, error);
    }
  }

  incident(guild.id, { kind: 'panic', severity: 'high', actorId, action: 'lockdown', detail: { channels: changed, failed } });
  await alert(
    guild.client,
    guild.id,
    embeds.compose({
      kind: failed ? 'warning' : 'error',
      section: 'SECURITY',
      title: 'PANIC MODE ACTIVE',
      description: failed ? 'Lockdown is active, but one or more channels could not be changed. Review the failed channels before relying on the lockdown.' : 'Public channels are locked for @everyone. Staff and administrators keep access.',
      fields: [
        { name: 'Channels locked', value: String(changed), inline: true },
        { name: 'Failed changes', value: String(failed), inline: true },
      ],
      timestamp: true,
    }),
  );
  return { channels: changed, failed, config: cfg };
}

async function panicOff(guild, actorId) {
  const me = guild.members?.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    throw new UserError('EREBUS needs Manage Channels before it can restore panic-mode channel permissions.');
  }
  const rows = db().prepare('SELECT * FROM lockdown_channels WHERE guild_id = ?').all(guild.id);
  const everyone = guild.roles.everyone;
  let restored = 0;
  let failed = 0;
  let missing = 0;

  for (const row of rows) {
    const channel = guild.channels.cache.get(row.channel_id) || await guild.channels.fetch(row.channel_id).catch(() => null);
    if (!channel) {
      db().prepare('DELETE FROM lockdown_channels WHERE guild_id = ? AND channel_id = ?').run(guild.id, row.channel_id);
      missing += 1;
      continue;
    }
    try {
      const previous = JSON.parse(row.previous || '{}');
      const allow = BigInt(previous.allow || 0);
      const deny = BigInt(previous.deny || 0);
      const wasAllowed = (allow & PermissionFlagsBits.SendMessages) !== 0n;
      const wasDenied = (deny & PermissionFlagsBits.SendMessages) !== 0n;
      await channel.permissionOverwrites.edit(
        everyone,
        { SendMessages: wasDenied ? false : wasAllowed ? true : null },
        { reason: `Panic mode ended by ${actorId}` },
      );
      db().prepare('DELETE FROM lockdown_channels WHERE guild_id = ? AND channel_id = ?').run(guild.id, row.channel_id);
      restored += 1;
    } catch (error) {
      failed += 1;
      logger.warn(`Panic mode could not restore channel ${row.channel_id} in ${guild.id}`, error);
      // Keep the failed snapshot for a later retry. Never discard recovery data.
    }
  }

  const remaining = db().prepare('SELECT COUNT(*) AS n FROM lockdown_channels WHERE guild_id = ?').get(guild.id).n;
  save(guild.id, { panic: remaining ? 1 : 0 });
  incident(guild.id, { kind: 'panic', severity: failed ? 'high' : 'medium', actorId, action: 'restore', detail: { restored, failed, missing, remaining } });
  return { restored, failed, missing, remaining, active: remaining > 0 };
}

/* ------------------------------------------------------------- trust list */

/**
 * Owners can exempt specific accounts (for example a co-owner who reorganises
 * channels) from anti-nuke containment. The bot itself, bot owners and the
 * server owner are always exempt; nobody else is exempt implicitly.
 */
function isTrusted(guildId, userId) {
  return Boolean(db().prepare('SELECT 1 FROM trusted_users WHERE guild_id = ? AND user_id = ?').get(String(guildId), String(userId)));
}

function trust(guildId, userId, addedBy, note = null) {
  db().prepare(`INSERT INTO trusted_users (guild_id, user_id, added_by, note, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET note = excluded.note`)
    .run(String(guildId), String(userId), String(addedBy), note ? String(note).slice(0, 200) : null, Date.now());
}

function untrust(guildId, userId) {
  return db().prepare('DELETE FROM trusted_users WHERE guild_id = ? AND user_id = ?').run(String(guildId), String(userId)).changes === 1;
}

function trustedUsers(guildId) {
  return db().prepare('SELECT * FROM trusted_users WHERE guild_id = ? ORDER BY created_at').all(String(guildId));
}

/* --------------------------------------------------------------- previews */

/** What panic mode would change, without changing anything. */
function panicPreview(guild) {
  const everyone = guild.roles.everyone;
  const me = guild.members?.me;
  const lockable = [];
  const blocked = [];
  for (const channel of guild.channels.cache.values()) {
    if (!channel?.isTextBased?.() || channel.isThread?.() || !channel.permissionOverwrites?.edit) continue;
    if (!channel.permissionsFor(everyone)?.has(PermissionFlagsBits.SendMessages)) continue;
    if (me && !channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageRoles) && !me.permissions.has(PermissionFlagsBits.Administrator)) {
      blocked.push({ id: channel.id, name: channel.name });
    } else {
      lockable.push({ id: channel.id, name: channel.name });
    }
  }
  return {
    active: Boolean(config(guild.id).panic),
    canManageChannels: Boolean(me?.permissions.has(PermissionFlagsBits.ManageChannels)),
    lockable,
    blocked,
  };
}

function recoverPreview(guild) {
  const rows = db().prepare('SELECT channel_id FROM lockdown_channels WHERE guild_id = ?').all(guild.id);
  const present = rows.filter((row) => guild.channels.cache.has(row.channel_id)).length;
  return { active: Boolean(config(guild.id).panic), records: rows.length, present, missing: rows.length - present };
}

/** Minimum tier allowed to confirm panic or recovery (owner-configurable). */
function panicTier(guildId) {
  const value = setting(guildId, 'security.panic.tier', 'admin');
  return ['admin', 'owner'].includes(value) ? value : 'admin';
}

function statusEmbed(guildId) {
  const cfg = config(guildId);
  const incidents = recentIncidents(guildId, 3);
  return embeds.info({
    section: 'SECURITY',
    title: 'SECURITY STATUS',
    description: cfg.panic ? '**Panic mode is active.** Public channels are locked.' : 'No emergency lockdown is active.',
    fields: [
      { name: 'Anti-raid', value: cfg.antiraid ? `${cfg.raid_threshold} joins / ${Math.round(cfg.raid_window_ms / 1000)}s — ${cfg.raid_action}` : 'Off', inline: true },
      { name: 'Anti-nuke', value: cfg.antinuke ? `${cfg.nuke_threshold} actions / ${Math.round(cfg.nuke_window_ms / 1000)}s` : 'Off', inline: true },
      { name: 'Quarantine role', value: cfg.quarantine_role ? `<@&${cfg.quarantine_role}>` : 'Not set', inline: true },
      {
        name: 'Recent incidents',
        value: incidents.length
          ? incidents.map((row) => `**${row.kind}** — <t:${Math.floor(row.created_at / 1000)}:R>${row.actor_id ? ` by <@${row.actor_id}>` : ''}`).join('\n')
          : 'None recorded.',
      },
    ],
  });
}

module.exports = {
  DEFAULTS,
  config,
  save,
  incident,
  recentIncidents,
  onMemberJoin,
  inspect,
  quarantine,
  panicOn,
  panicOff,
  panicPreview,
  recoverPreview,
  panicTier,
  isTrusted,
  trust,
  untrust,
  trustedUsers,
  statusEmbed,
  AuditLogEvent,
};

/* ----------------------------------------------------- confirmation flows */

const { Events } = require('discord.js');
const sessions = require('../core/sessions');
const layouts = require('../ui/layouts');
const ui = require('../ui/components');
const text = require('../ui/text');
const authz = require('../security/authz');
const { cid } = require('../core/interactions');

/** Permissions that make a role administrative or moderating, one flag each. */
const DANGEROUS_FLAGS = Object.freeze([
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MentionEveryone,
]);
/** The same set as one bitmask, for comparing permission changes. */
const DANGEROUS_PERMISSIONS = DANGEROUS_FLAGS.reduce((mask, bit) => mask | bit, 0n);

/** The dangerous permissions a role holds (an empty list when it has none). */
function dangerousPermissionsOf(role) {
  return DANGEROUS_FLAGS.filter((flag) => Boolean(role?.permissions?.has?.(flag)));
}

function dangerousGain(before, after) {
  return (after.permissions.bitfield & ~before.permissions.bitfield) & DANGEROUS_PERMISSIONS;
}

function requirePanicTier(interaction) {
  const tier = panicTier(interaction.guild.id);
  authz.requireTier(interaction.member, interaction.guild, tier,
    `Emergency lockdown needs the ${authz.LABELS[tier]} tier in this server.`);
}

function channelList(list, limit = 12) {
  if (!list.length) return 'none';
  const shown = list.slice(0, limit).map((channel) => `#${channel.name}`).join(', ');
  return list.length > limit ? `${shown} and ${list.length - limit} more` : shown;
}

/** Preview of panic mode. Nothing changes until the same person confirms. */
function previewPanic(interaction) {
  requirePanicTier(interaction);
  const guild = interaction.guild;
  const preview = panicPreview(guild);
  if (preview.active) throw new UserError('Panic mode is already active. Use /security recover to end it.');
  if (!preview.canManageChannels) throw new UserError('EREBUS needs the Manage Channels permission before it can lock channels.');
  if (!preview.lockable.length) throw new UserError('No channel currently lets @everyone send messages, so there is nothing to lock.');
  const expiresAt = Date.now() + sessions.DEFAULT_TTL;
  const id = sessions.create({ guildId: guild.id, userId: interaction.user.id, action: 'security.panic', target: guild.id });
  return ui.message([layouts.confirm({
    eyebrow: 'Security',
    title: 'Lock the server?',
    summary: 'Panic mode stops @everyone from sending messages in public channels. Staff keep access. Every change is recorded so /security recover can restore the exact previous permissions.',
    impact: [
      `${text.plural(preview.lockable.length, 'channel')} will be locked: ${channelList(preview.lockable)}`,
      ...(preview.blocked.length ? [`${text.plural(preview.blocked.length, 'channel')} cannot be changed by EREBUS and will stay open: ${channelList(preview.blocked)}`] : []),
      'An incident is recorded and the security log is notified.',
    ],
    confirmId: cid('sec', 'panicGo', id),
    cancelId: cid('sec', 'cancel', id),
    confirmLabel: 'Lock public channels',
    expiresAt,
  })], { ephemeral: true });
}

function previewRecover(interaction) {
  requirePanicTier(interaction);
  const guild = interaction.guild;
  const preview = recoverPreview(guild);
  if (!preview.active && !preview.records) throw new UserError('Panic mode is not active and there is nothing to restore.');
  const id = sessions.create({ guildId: guild.id, userId: interaction.user.id, action: 'security.recover', target: guild.id });
  return ui.message([layouts.confirm({
    eyebrow: 'Security',
    title: 'End the lockdown?',
    summary: 'Recovery restores the @everyone send permission each locked channel had before panic mode, exactly as it was recorded.',
    impact: [
      `${text.plural(preview.present, 'channel')} will be restored.`,
      ...(preview.missing ? [`${text.plural(preview.missing, 'recorded channel')} no longer exist and will be cleared from the recovery list.`] : []),
    ],
    confirmId: cid('sec', 'recoverGo', id),
    cancelId: cid('sec', 'cancel', id),
    confirmLabel: 'Restore channels',
    danger: false,
    expiresAt: Date.now() + sessions.DEFAULT_TTL,
  })], { ephemeral: true });
}

mod.button('sec', 'panicGo', async ({ interaction, args }) => {
  sessions.consume(args[0], { userId: interaction.user.id, guildId: interaction.guildId, action: 'security.panic', target: interaction.guildId });
  requirePanicTier(interaction);
  await interaction.deferUpdate();
  const result = await panicOn(interaction.guild, interaction.user.id);
  await interaction.editReply(layouts.noticeMessage({
    tone: result.failed ? 'warning' : 'success',
    title: result.failed ? 'Lockdown active with failures' : 'Lockdown active',
    body: `${text.plural(result.channels, 'channel')} locked${result.failed ? `, ${result.failed} could not be changed — review them before relying on the lockdown` : ''}. Use /security recover when it is safe.`,
  }));
});

mod.button('sec', 'recoverGo', async ({ interaction, args }) => {
  sessions.consume(args[0], { userId: interaction.user.id, guildId: interaction.guildId, action: 'security.recover', target: interaction.guildId });
  requirePanicTier(interaction);
  await interaction.deferUpdate();
  const result = await panicOff(interaction.guild, interaction.user.id);
  await interaction.editReply(layouts.noticeMessage(result.active
    ? { tone: 'warning', title: 'Recovery incomplete', body: `${result.restored} restored, ${result.failed} failed, ${result.remaining} still recorded. Panic mode stays active until every recorded channel is restored. Fix the permissions and run /security recover again.` }
    : { tone: 'success', title: 'Lockdown ended', body: `${text.plural(result.restored, 'channel')} restored${result.missing ? `; ${result.missing} missing channel(s) cleared from recovery` : ''}.` }));
});

mod.button('sec', 'cancel', async ({ interaction, args }) => {
  sessions.cancel(args[0], interaction.user.id);
  await interaction.update(layouts.noticeMessage({ tone: 'info', title: 'Cancelled', body: 'Nothing was changed.' }));
});

/* ------------------------------------------------------ gateway listeners */

mod.on(Events.GuildMemberAdd, (member) => onMemberJoin(member), { priority: 100, label: 'security:anti-raid' });
mod.on(Events.GuildMemberRemove, (member) => member.guild
  && inspect(member.guild, { type: AuditLogEvent.MemberKick, label: 'member kicked', targetId: member.id, targetName: member.user?.tag }),
{ label: 'security:kick-watch' });
mod.on(Events.GuildBanAdd, (ban) => inspect(ban.guild, { type: AuditLogEvent.MemberBanAdd, label: 'member banned', targetId: ban.user.id, targetName: ban.user.tag }),
  { label: 'security:ban-watch' });
mod.on(Events.ChannelCreate, (channel) => channel.guild
  && inspect(channel.guild, { type: AuditLogEvent.ChannelCreate, label: 'channel created', targetId: channel.id, targetName: channel.name }),
{ label: 'security:channel-create-watch' });
mod.on(Events.ChannelDelete, (channel) => channel.guild
  && inspect(channel.guild, { type: AuditLogEvent.ChannelDelete, label: 'channel deleted', targetId: channel.id, targetName: channel.name }),
{ label: 'security:channel-delete-watch' });
mod.on(Events.GuildRoleCreate, (role) => role.guild
  && inspect(role.guild, { type: AuditLogEvent.RoleCreate, label: 'role created', targetId: role.id, targetName: role.name }),
{ label: 'security:role-create-watch' });
mod.on(Events.GuildRoleDelete, (role) => role.guild
  && inspect(role.guild, { type: AuditLogEvent.RoleDelete, label: 'role deleted', targetId: role.id, targetName: role.name }),
{ label: 'security:role-delete-watch' });
mod.on(Events.GuildRoleUpdate, (before, after) => after.guild && dangerousGain(before, after) !== 0n
  && inspect(after.guild, { type: AuditLogEvent.RoleUpdate, label: 'dangerous role permissions added', targetId: after.id, targetName: after.name }),
{ label: 'security:role-permission-watch' });

Object.assign(module.exports, { previewPanic, previewRecover, dangerousGain, dangerousPermissionsOf, DANGEROUS_FLAGS, DANGEROUS_PERMISSIONS });

module.exports.manifest = mod.manifest;
