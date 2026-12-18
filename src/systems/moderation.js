'use strict';

/**
 * Moderation: a case for every action, recorded truthfully.
 *
 * Lifecycle of an action that touches Discord:
 *   1. validate (actor tier is checked by the command policy; here: target,
 *      hierarchy, bot permissions, duration, idempotency)
 *   2. open the case as `pending`
 *   3. perform the Discord action
 *   4. mark the case `applied` (with the Discord reference) or `failed`
 *      (with the reason Discord gave) — a failed action never shows as done
 * If step 4 cannot be written after Discord succeeded, the case stays
 * `pending` and diagnostics reports it as needing review.
 *
 * Every change to a case (reason edits, voiding, expiry) is kept in
 * case_events with the before and after values. Nothing is overwritten
 * without that trail.
 */
const { PermissionFlagsBits } = require('discord.js');
const { defineModule } = require('../core/manifest');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const audit = require('../services/audit');
const settings = require('../core/settings');
const authz = require('../security/authz');
const logger = require('../core/logger');
const jobs = require('../core/jobs');
const { UserError, discordCode, DISCORD_CODES } = require('../core/errors');
const { formatDuration } = require('../utils/format');
const { memberRoleIds } = require('../utils/rolePolicy');
const text = require('../ui/text');

const mod = defineModule('moderation', { description: 'Case-based moderation' });

const MAX_TIMEOUT_MS = 28 * 86_400_000;
const MAX_TEMPBAN_MS = 365 * 86_400_000;
const STATUS = Object.freeze({ PENDING: 'pending', APPLIED: 'applied', FAILED: 'failed', VOIDED: 'voided' });
const REVERSIBLE = new Set(['ban', 'tempban', 'timeout']);

/* ---------------------------------------------------------------- cases */

function nextCaseNo(guildId) {
  return db().prepare('SELECT COALESCE(MAX(case_no), 0) + 1 AS n FROM cases WHERE guild_id = ?').get(String(guildId)).n;
}

function caseEvent(guildId, caseNo, { actorId = null, type, before = null, after = null, note = null }) {
  db().prepare(`INSERT INTO case_events (guild_id, case_no, actor_id, event_type, before_json, after_json, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(String(guildId), caseNo, actorId, type,
    before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after), note, Date.now());
}

function openCase({ guildId, kind, userId, moderatorId, reason, durationMs = null, status = STATUS.APPLIED, relatedCase = null }) {
  return db().transaction(() => {
    const caseNo = nextCaseNo(guildId);
    const now = Date.now();
    db().prepare(`INSERT INTO cases (guild_id, case_no, kind, user_id, moderator_id, reason, duration_ms, expires_at, active, created_at, status, related_case, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      String(guildId), caseNo, kind, String(userId), String(moderatorId), reason || null, durationMs || null,
      durationMs ? now + durationMs : null, status === STATUS.APPLIED ? 1 : 0, now, status, relatedCase, now,
    );
    caseEvent(guildId, caseNo, { actorId: moderatorId, type: 'created', after: { kind, status, reason: reason || null, durationMs } });
    return caseNo;
  })();
}

/** Create an already-applied case (actions with no Discord step, such as warnings). */
function recordCase(options) {
  return openCase({ ...options, status: STATUS.APPLIED });
}

/** Status change and its event are written together or not at all. */
function markApplied(guildId, caseNo, { discordRef = null, actorId = null } = {}) {
  db().transaction(() => {
    db().prepare(`UPDATE cases SET status = 'applied', active = 1, discord_ref = ?, updated_at = ? WHERE guild_id = ? AND case_no = ?`)
      .run(discordRef, Date.now(), String(guildId), caseNo);
    caseEvent(guildId, caseNo, { actorId, type: 'applied', after: { status: STATUS.APPLIED, discordRef } });
  })();
}

function markFailed(guildId, caseNo, error, actorId = null) {
  const message = describeFailure(error);
  db().transaction(() => {
    db().prepare(`UPDATE cases SET status = 'failed', active = 0, error = ?, updated_at = ? WHERE guild_id = ? AND case_no = ?`)
      .run(message, Date.now(), String(guildId), caseNo);
    caseEvent(guildId, caseNo, { actorId, type: 'failed', after: { status: STATUS.FAILED }, note: message });
  })();
  return message;
}

function describeFailure(error) {
  const code = discordCode(error);
  if (code === DISCORD_CODES.MISSING_PERMISSIONS) return 'Discord said EREBUS is missing a permission for this.';
  if (code === DISCORD_CODES.UNKNOWN_MEMBER) return 'That member is no longer in the server.';
  if (code === DISCORD_CODES.UNKNOWN_USER) return 'Discord does not know that user.';
  if (code === 10026) return 'That user is not banned.';
  return text.truncate(error?.message || String(error), 200);
}

/**
 * Run a Discord action inside a case. Returns the case number when it was
 * applied; throws a UserError naming the case and Discord's reason when not.
 */
async function withCase(options, action) {
  const caseNo = openCase({ ...options, status: STATUS.PENDING });
  let ref;
  try {
    ref = await action(caseNo);
  } catch (error) {
    logger.warn(`Moderation action ${options.kind} failed (case ${caseNo})`, error);
    let why;
    try {
      why = markFailed(options.guildId, caseNo, error, options.moderatorId);
    } catch (recordError) {
      logger.error(`Case ${caseNo} could not be marked failed; it stays pending for review`, recordError);
      throw new UserError(`${describeFailure(error)} Nothing was changed. Case #${caseNo} could not be updated and is listed for review in diagnostics.`, { code: 'MODERATION_FAILED' });
    }
    throw new UserError(`${why} Nothing was changed; case #${caseNo} records the failed attempt.`, { code: 'MODERATION_FAILED' });
  }
  try {
    markApplied(options.guildId, caseNo, { discordRef: ref ? String(ref) : null, actorId: options.moderatorId });
  } catch (error) {
    logger.error(`Moderation action ${options.kind} succeeded but case ${caseNo} could not be finalised; it stays pending for review`, error);
  }
  return caseNo;
}

function getCase(guildId, caseNo) {
  return db().prepare('SELECT * FROM cases WHERE guild_id = ? AND case_no = ?').get(String(guildId), Number(caseNo)) || null;
}

function caseHistory(guildId, caseNo) {
  return db().prepare('SELECT * FROM case_events WHERE guild_id = ? AND case_no = ? ORDER BY id').all(String(guildId), Number(caseNo));
}

function history(guildId, userId, limit = 10, offset = 0) {
  return db().prepare('SELECT * FROM cases WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(String(guildId), String(userId), limit, offset);
}

function historyCount(guildId, userId) {
  return db().prepare('SELECT COUNT(*) AS n FROM cases WHERE guild_id = ? AND user_id = ?').get(String(guildId), String(userId)).n;
}

function recent(guildId, limit = 10) {
  return db().prepare('SELECT * FROM cases WHERE guild_id = ? ORDER BY id DESC LIMIT ?').all(String(guildId), limit);
}

/** Cases whose Discord action succeeded but whose record was never finalised. */
function stuckCases(guildId, olderThanMs = 5 * 60_000) {
  return db().prepare(`SELECT * FROM cases WHERE guild_id = ? AND status = 'pending' AND created_at < ? ORDER BY id`)
    .all(String(guildId), Date.now() - olderThanMs);
}

function setReason(guildId, caseNo, reason, editorId) {
  const row = getCase(guildId, caseNo);
  if (!row) throw new UserError(`Case #${caseNo} does not exist.`);
  if ((row.reason || '') === reason) return row;
  db().prepare('UPDATE cases SET reason = ?, updated_at = ? WHERE guild_id = ? AND case_no = ?').run(reason, Date.now(), String(guildId), Number(caseNo));
  caseEvent(guildId, caseNo, { actorId: editorId, type: 'reason-edited', before: { reason: row.reason }, after: { reason } });
  audit.record({ guildId, kind: 'moderation.case_edit', actorId: editorId, targetId: row.user_id, detail: { caseNo, before: row.reason, after: reason } });
  return { ...row, reason };
}

/**
 * Void a case recorded by mistake. The record stays, marked voided with the
 * reason; a warning stops counting toward escalation. Discord actions are
 * not reversed here (use unban / untimeout), and the reply says so.
 */
function voidCase(guildId, caseNo, { actorId, reason, member, guild }) {
  const row = getCase(guildId, caseNo);
  if (!row) throw new UserError(`Case #${caseNo} does not exist.`);
  if (row.status === STATUS.VOIDED) throw new UserError(`Case #${caseNo} is already voided.`);
  if (String(row.moderator_id) !== String(actorId) && member && guild) {
    authz.requireTier(member, guild, 'admin', 'Voiding a case someone else created needs the Administrator tier.');
  }
  db().prepare(`UPDATE cases SET status = 'voided', active = 0, resolution = ?, updated_at = ? WHERE guild_id = ? AND case_no = ?`)
    .run(reason, Date.now(), String(guildId), Number(caseNo));
  caseEvent(guildId, caseNo, { actorId, type: 'voided', before: { status: row.status, active: row.active }, after: { status: STATUS.VOIDED }, note: reason });
  audit.record({ guildId, kind: 'moderation.case_voided', actorId, targetId: row.user_id, detail: { caseNo, reason } });
  return { ...row, status: STATUS.VOIDED, stillInEffect: REVERSIBLE.has(row.kind) && Boolean(row.active) };
}

/* ------------------------------------------------------------ validation */

function requireTarget(interaction, target, { allowSelf = false } = {}) {
  const guild = interaction.guild;
  if (!target) throw new UserError('That member could not be found in this server.');
  if (!allowSelf && target.id === interaction.user.id) throw new UserError('You cannot moderate yourself.');
  if (target.id === guild.ownerId) throw new UserError('The server owner cannot be moderated.');
  if (target.id === interaction.client.user.id) throw new UserError('EREBUS will not act on itself.');
  const actor = authz.resolve(interaction.member, guild);
  if (require('./security').isTrusted(guild.id, target.id) && !actor.botOwner && !actor.serverOwner) {
    throw new UserError('That account is on the trusted list; only the server owner can moderate it.');
  }
  const targetTier = authz.resolve(target, guild);
  if (targetTier.value >= actor.value && !actor.botOwner && !actor.serverOwner) {
    throw new UserError(`That member has the ${targetTier.label} tier, which is not below yours.`);
  }
  const me = guild.members.me;
  const actorTop = interaction.member?.roles?.highest?.position ?? 0;
  if (!actor.botOwner && !actor.serverOwner && actorTop <= target.roles.highest.position) {
    throw new UserError('That member is equal to or above you in the role hierarchy.');
  }
  if (!me || me.roles.highest.position <= target.roles.highest.position) {
    throw new UserError('That member is above EREBUS in the role list. Move the EREBUS role higher first.');
  }
}

function requireBotPermission(guild, flag, label) {
  if (!guild.members.me?.permissions.has(flag)) throw new UserError(`EREBUS needs the ${label} permission for this.`);
}

function cleanReason(reason, { required = false } = {}) {
  const value = String(reason || '').trim();
  if (required && !value) throw new UserError('Give a reason for this action.');
  if (value.length > 300) throw new UserError('Keep the reason under 300 characters.');
  return value;
}

/* ---------------------------------------------------------------- logging */

function routeFor(guildId, kind) {
  if (settings.get(guildId, `logging.moderation.${kind}`, null)) return `moderation.${kind}`;
  if (['ban', 'tempban', 'softban', 'unban'].includes(kind) && settings.get(guildId, 'logging.moderation.ban', null)) return 'moderation.ban';
  if (settings.get(guildId, 'logging.moderation', null)) return 'moderation';
  return `moderation.${kind}`;
}

async function announce(client, guild, { kind, targetId, moderatorId, reason, durationMs, caseNo, extra = [] }) {
  const embed = embeds.moderation({
    action: kind, targetId, moderatorId, reason, duration: durationMs ? formatDuration(durationMs) : null, caseNo,
  });
  if (extra.length) embed.addFields(extra);
  audit.record({ guildId: guild.id, kind: `moderation.${kind}`, actorId: moderatorId, targetId, detail: { caseNo, reason, durationMs } });
  await audit.mirror(client, guild.id, routeFor(guild.id, kind), embed).catch((error) => logger.warn('Moderation log failed', error));
}

async function notify(user, guild, message) {
  if (!user || user.bot) return false;
  return user.send({ embeds: [embeds.warning(message, `Moderation in ${text.escape(guild.name)}`)] }).then(() => true).catch(() => false);
}

/* ---------------------------------------------------------------- actions */

async function ban({ client, guild, interaction, target, reason, durationMs = null, deleteDays = 0 }) {
  requireTarget(interaction, target);
  requireBotPermission(guild, PermissionFlagsBits.BanMembers, 'Ban Members');
  if (durationMs && durationMs > MAX_TEMPBAN_MS) throw new UserError('Temporary bans can last at most 365 days.');
  if (!target.bannable) throw new UserError('Discord will not let EREBUS ban that member.');
  const why = cleanReason(reason);
  const kind = durationMs ? 'tempban' : 'ban';
  await notify(target.user, guild, `You were banned${durationMs ? ` for ${formatDuration(durationMs)}` : ''}.\nReason: ${why || 'No reason given'}`);
  const caseNo = await withCase({ guildId: guild.id, kind, userId: target.id, moderatorId: interaction.user.id, reason: why, durationMs }, async (no) => {
    await target.ban({ reason: `Case #${no}: ${why || 'no reason'} (by ${interaction.user.id})`, deleteMessageSeconds: Math.min(Math.max(deleteDays, 0), 7) * 86_400 });
    return target.id;
  });
  if (durationMs) jobs.schedule('moderation.unban', Date.now() + durationMs, { guildId: guild.id, userId: target.id, caseNo }, { guildId: guild.id });
  await announce(client, guild, { kind, targetId: target.id, moderatorId: interaction.user.id, reason: why, durationMs, caseNo });
  return caseNo;
}

/** Ban, delete recent messages, then lift the ban at once. */
async function softban({ client, guild, interaction, target, reason, deleteDays = 1 }) {
  requireTarget(interaction, target);
  requireBotPermission(guild, PermissionFlagsBits.BanMembers, 'Ban Members');
  if (!target.bannable) throw new UserError('Discord will not let EREBUS ban that member.');
  const why = cleanReason(reason);
  const caseNo = await withCase({ guildId: guild.id, kind: 'softban', userId: target.id, moderatorId: interaction.user.id, reason: why }, async (no) => {
    await target.ban({ reason: `Case #${no} softban: ${why || 'no reason'}`, deleteMessageSeconds: Math.min(Math.max(deleteDays, 1), 7) * 86_400 });
    await guild.bans.remove(target.id, `Case #${no} softban: ban lifted`);
    return target.id;
  });
  await announce(client, guild, { kind: 'softban', targetId: target.id, moderatorId: interaction.user.id, reason: why, caseNo, extra: [{ name: 'Messages removed', value: `Last ${Math.min(Math.max(deleteDays, 1), 7)} day(s)` }] });
  return caseNo;
}

async function kick({ client, guild, interaction, target, reason }) {
  requireTarget(interaction, target);
  requireBotPermission(guild, PermissionFlagsBits.KickMembers, 'Kick Members');
  if (!target.kickable) throw new UserError('Discord will not let EREBUS kick that member.');
  const why = cleanReason(reason);
  await notify(target.user, guild, `You were removed from the server.\nReason: ${why || 'No reason given'}`);
  const caseNo = await withCase({ guildId: guild.id, kind: 'kick', userId: target.id, moderatorId: interaction.user.id, reason: why }, async (no) => {
    await target.kick(`Case #${no}: ${why || 'no reason'}`);
    return target.id;
  });
  await announce(client, guild, { kind: 'kick', targetId: target.id, moderatorId: interaction.user.id, reason: why, caseNo });
  return caseNo;
}

async function timeout({ client, guild, interaction, target, reason, durationMs }) {
  requireTarget(interaction, target);
  requireBotPermission(guild, PermissionFlagsBits.ModerateMembers, 'Timeout Members');
  if (!durationMs || durationMs < 5_000) throw new UserError('Use a duration like `10m`, `2h` or `3d`.');
  if (durationMs > MAX_TIMEOUT_MS) throw new UserError('Discord caps timeouts at 28 days.');
  if (!target.moderatable) throw new UserError('Discord will not let EREBUS time that member out.');
  const why = cleanReason(reason);
  const caseNo = await withCase({ guildId: guild.id, kind: 'timeout', userId: target.id, moderatorId: interaction.user.id, reason: why, durationMs }, async (no) => {
    await target.timeout(durationMs, `Case #${no}: ${why || 'no reason'}`);
    return target.id;
  });
  await notify(target.user, guild, `You were timed out for ${formatDuration(durationMs)}.\nReason: ${why || 'No reason given'}`);
  await announce(client, guild, { kind: 'timeout', targetId: target.id, moderatorId: interaction.user.id, reason: why, durationMs, caseNo });
  return caseNo;
}

async function untimeout({ client, guild, interaction, target, reason }) {
  requireTarget(interaction, target);
  requireBotPermission(guild, PermissionFlagsBits.ModerateMembers, 'Timeout Members');
  if (!target.communicationDisabledUntilTimestamp || target.communicationDisabledUntilTimestamp < Date.now()) {
    throw new UserError('That member is not timed out.');
  }
  const why = cleanReason(reason);
  const caseNo = await withCase({ guildId: guild.id, kind: 'untimeout', userId: target.id, moderatorId: interaction.user.id, reason: why }, async (no) => {
    await target.timeout(null, `Case #${no}: ${why || 'timeout removed'}`);
    return target.id;
  });
  db().prepare(`UPDATE cases SET active = 0, updated_at = ? WHERE guild_id = ? AND user_id = ? AND kind = 'timeout' AND active = 1`).run(Date.now(), guild.id, target.id);
  await announce(client, guild, { kind: 'untimeout', targetId: target.id, moderatorId: interaction.user.id, reason: why, caseNo });
  return caseNo;
}

async function warn({ client, guild, interaction, target, reason }) {
  requireTarget(interaction, target);
  const why = cleanReason(reason, { required: true });
  const caseNo = recordCase({ guildId: guild.id, kind: 'warn', userId: target.id, moderatorId: interaction.user.id, reason: why });
  await notify(target.user, guild, `A warning was added to your record.\nReason: ${why}`);
  await announce(client, guild, { kind: 'warn', targetId: target.id, moderatorId: interaction.user.id, reason: why, caseNo });
  const escalated = await escalate(client, guild, target).catch((error) => {
    logger.warn('Warning escalation failed', error);
    return null;
  });
  return { caseNo, escalated };
}

/** Remove a warning: the given case, or the member's most recent active one. */
function unwarn({ guild, interaction, target, caseNo = null, reason }) {
  const why = cleanReason(reason, { required: true });
  const row = caseNo
    ? getCase(guild.id, caseNo)
    : db().prepare(`SELECT * FROM cases WHERE guild_id = ? AND user_id = ? AND kind = 'warn' AND status = 'applied' AND active = 1 ORDER BY id DESC LIMIT 1`).get(guild.id, target.id);
  if (!row || row.kind !== 'warn' || String(row.user_id) !== String(target.id)) throw new UserError(caseNo ? `Case #${caseNo} is not a warning for that member.` : 'That member has no active warnings.');
  return voidCase(guild.id, row.case_no, { actorId: interaction.user.id, reason: why, member: interaction.member, guild });
}

async function unban({ client, guild, userId, reason, moderatorId }) {
  requireBotPermission(guild, PermissionFlagsBits.BanMembers, 'Ban Members');
  const existing = await guild.bans.fetch(String(userId)).catch((error) => {
    if (discordCode(error) === 10026) return null;
    throw error;
  });
  if (!existing) throw new UserError('That user is not banned.');
  const why = cleanReason(reason);
  const caseNo = await withCase({ guildId: guild.id, kind: 'unban', userId, moderatorId, reason: why }, async (no) => {
    await guild.bans.remove(String(userId), `Case #${no}: ${why || 'unbanned'}`);
    return userId;
  });
  db().prepare(`UPDATE cases SET active = 0, updated_at = ? WHERE guild_id = ? AND user_id = ? AND kind IN ('ban', 'tempban') AND active = 1`).run(Date.now(), guild.id, String(userId));
  jobs.cancel('moderation.unban', { guildId: guild.id, userId: String(userId) });
  await announce(client, guild, { kind: 'unban', targetId: userId, moderatorId, reason: why, caseNo });
  return caseNo;
}

async function nickname({ client, guild, interaction, target, nick, reason }) {
  requireTarget(interaction, target, { allowSelf: false });
  requireBotPermission(guild, PermissionFlagsBits.ManageNicknames, 'Manage Nicknames');
  const next = String(nick || '').trim();
  if (next.length > 32) throw new UserError('Nicknames can be at most 32 characters.');
  const before = target.nickname || null;
  if ((before || '') === next) throw new UserError('That is already their nickname.');
  const why = cleanReason(reason);
  const caseNo = await withCase({ guildId: guild.id, kind: 'nickname', userId: target.id, moderatorId: interaction.user.id, reason: why }, async (no) => {
    await target.setNickname(next || null, `Case #${no}: ${why || 'nickname changed'}`);
    return target.id;
  });
  caseEvent(guild.id, caseNo, { actorId: interaction.user.id, type: 'nickname', before: { nickname: before }, after: { nickname: next || null } });
  await announce(client, guild, { kind: 'nickname', targetId: target.id, moderatorId: interaction.user.id, reason: why, caseNo, extra: [{ name: 'Nickname', value: `${text.escape(before || 'none')} → ${text.escape(next || 'none')}` }] });
  return caseNo;
}

async function clear({ interaction, count, target = null }) {
  const channel = interaction.channel;
  const me = interaction.guild.members.me;
  if (!channel?.permissionsFor(me)?.has([PermissionFlagsBits.ManageMessages, PermissionFlagsBits.ReadMessageHistory])) {
    throw new UserError('EREBUS needs Manage Messages and Read Message History in this channel.');
  }
  const fetched = await channel.messages.fetch({ limit: 100 });
  const cutoff = Date.now() - 14 * 86_400_000 + 60_000;
  const candidates = [...fetched.values()].filter((message) => !message.pinned && message.createdTimestamp > cutoff && (!target || message.author.id === target.id)).slice(0, count);
  if (!candidates.length) throw new UserError('No messages here can be deleted (Discord only bulk-deletes messages under 14 days old).');
  const deleted = await channel.bulkDelete(candidates, true);
  audit.record({ guildId: interaction.guildId, kind: 'moderation.purge', actorId: interaction.user.id, targetId: target?.id || null, channelId: channel.id, detail: { requested: count, deleted: deleted.size } });
  return deleted.size;
}

async function slowmode({ interaction, channel, seconds, reason }) {
  if (!channel?.isTextBased?.() || typeof channel.setRateLimitPerUser !== 'function') throw new UserError('Slowmode works in text channels and threads.');
  if (!channel.permissionsFor(interaction.guild.members.me)?.has(PermissionFlagsBits.ManageChannels)) throw new UserError(`EREBUS needs Manage Channels in <#${channel.id}>.`);
  if (seconds < 0 || seconds > 21_600) throw new UserError('Slowmode can be between 0 seconds and 6 hours.');
  const before = channel.rateLimitPerUser || 0;
  await channel.setRateLimitPerUser(seconds, cleanReason(reason) || `Slowmode by ${interaction.user.id}`);
  audit.record({ guildId: interaction.guildId, kind: 'moderation.slowmode', actorId: interaction.user.id, channelId: channel.id, detail: { before, after: seconds } });
  return { before, after: seconds };
}

/** Lock: deny @everyone Send Messages in one channel, remembering the exact previous state. */
async function lockChannel({ interaction, channel, reason }) {
  const guild = interaction.guild;
  if (!channel?.permissionOverwrites) throw new UserError('Choose a channel from this server.');
  if (!channel.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])) {
    throw new UserError(`EREBUS needs Manage Channels and Manage Permissions in <#${channel.id}>.`);
  }
  const key = `moderation.locks.${channel.id}`;
  if (settings.get(guild.id, key, null)) throw new UserError(`<#${channel.id}> is already locked.`);
  const overwrite = channel.permissionOverwrites.cache.get(guild.id);
  const previous = overwrite?.allow?.has(PermissionFlagsBits.SendMessages) ? 'allow' : overwrite?.deny?.has(PermissionFlagsBits.SendMessages) ? 'deny' : 'inherit';
  if (previous === 'deny') throw new UserError(`@everyone already cannot send messages in <#${channel.id}>.`);
  settings.set(guild.id, key, { previous, by: interaction.user.id, at: Date.now() });
  try {
    await channel.permissionOverwrites.edit(guild.id, { SendMessages: false }, { reason: cleanReason(reason) || `Locked by ${interaction.user.id}` });
  } catch (error) {
    settings.clear(guild.id, key);
    throw error;
  }
  audit.record({ guildId: guild.id, kind: 'moderation.lock', actorId: interaction.user.id, channelId: channel.id, detail: { previous } });
  return previous;
}

async function unlockChannel({ interaction, channel, reason }) {
  const guild = interaction.guild;
  const key = `moderation.locks.${channel.id}`;
  const state = settings.get(guild.id, key, null);
  if (!state) throw new UserError(`<#${channel.id}> was not locked with EREBUS.`);
  const restore = state.previous === 'allow' ? true : null;
  await channel.permissionOverwrites.edit(guild.id, { SendMessages: restore }, { reason: cleanReason(reason) || `Unlocked by ${interaction.user.id}` });
  settings.clear(guild.id, key);
  audit.record({ guildId: guild.id, kind: 'moderation.unlock', actorId: interaction.user.id, channelId: channel.id, detail: { restored: state.previous } });
  return state.previous;
}

/** Everything staff need to know about one member. */
function profile(guildId, userId) {
  const byKind = db().prepare(`SELECT kind, COUNT(*) AS n FROM cases WHERE guild_id = ? AND user_id = ? AND status = 'applied' GROUP BY kind ORDER BY n DESC`).all(String(guildId), String(userId));
  return {
    activeWarnings: activeWarnings(guildId, userId),
    byKind,
    total: historyCount(guildId, userId),
    voided: db().prepare(`SELECT COUNT(*) AS n FROM cases WHERE guild_id = ? AND user_id = ? AND status = 'voided'`).get(String(guildId), String(userId)).n,
    notes: db().prepare('SELECT COUNT(*) AS n FROM staff_notes WHERE guild_id = ? AND user_id = ?').get(String(guildId), String(userId)).n,
    recent: history(guildId, userId, 5),
  };
}

/* ------------------------------------------------------------- escalation */

function warnWindowMs(guildId) {
  return Number(settings.get(guildId, 'moderation.warn_window_ms', 30 * 86_400_000)) || 30 * 86_400_000;
}

function activeWarnings(guildId, userId) {
  return db().prepare(`SELECT COUNT(*) AS n FROM cases WHERE guild_id = ? AND user_id = ? AND kind = 'warn' AND active = 1 AND status = 'applied' AND created_at >= ?`)
    .get(String(guildId), String(userId), Date.now() - warnWindowMs(guildId)).n;
}

function escalationRules(guildId) {
  return db().prepare('SELECT * FROM warn_escalation WHERE guild_id = ? ORDER BY warns').all(String(guildId));
}

function setEscalation(guildId, warns, action, durationMs) {
  if (!['timeout', 'kick', 'ban'].includes(action)) throw new UserError('Escalation can timeout, kick or ban.');
  if (action === 'timeout' && (!durationMs || durationMs > MAX_TIMEOUT_MS)) throw new UserError('A timeout step needs a duration of at most 28 days.');
  db().prepare(`INSERT INTO warn_escalation (guild_id, warns, action, duration_ms) VALUES (?, ?, ?, ?)
    ON CONFLICT (guild_id, warns) DO UPDATE SET action = excluded.action, duration_ms = excluded.duration_ms`)
    .run(String(guildId), warns, action, action === 'timeout' ? durationMs : null);
}

function removeEscalation(guildId, warns) {
  return db().prepare('DELETE FROM warn_escalation WHERE guild_id = ? AND warns = ?').run(String(guildId), warns).changes > 0;
}

function exemptFromEscalation(guildId, member) {
  const exempt = new Set(settings.list(guildId, 'moderation.escalation_exempt_roles'));
  // memberRoleIds reads cached members and raw interaction payloads alike.
  return exempt.size > 0 && memberRoleIds(member).some((roleId) => exempt.has(roleId));
}

/**
 * Actions EREBUS takes on its own (escalation, auto moderation). The guards
 * are EREBUS's: never the owner, never itself, never above its role, never
 * a trusted account. Failures are recorded like any other case.
 */
async function systemAction({ client, guild, target, kind, reason, durationMs, source = 'automatic', relatedCase = null }) {
  if (!target || target.id === guild.ownerId || target.id === client.user.id) return null;
  if (require('./security').isTrusted(guild.id, target.id)) return null;
  const me = guild.members.me;
  if (!me || me.roles.highest.position <= target.roles.highest.position) return null;
  const note = `[${source}] ${reason || 'No reason provided'}`;
  const allowed = { timeout: target.moderatable, kick: target.kickable, ban: target.bannable }[kind];
  if (!allowed) return null;
  let caseNo;
  try {
    caseNo = await withCase({ guildId: guild.id, kind, userId: target.id, moderatorId: client.user.id, reason: note, durationMs: kind === 'timeout' ? Math.min(durationMs, MAX_TIMEOUT_MS) : null, relatedCase }, async (no) => {
      if (kind === 'timeout') await target.timeout(Math.min(durationMs, MAX_TIMEOUT_MS), `Case #${no}: ${note}`);
      else if (kind === 'kick') await target.kick(`Case #${no}: ${note}`);
      else await target.ban({ reason: `Case #${no}: ${note}` });
      return target.id;
    });
  } catch (error) {
    logger.warn(`Automatic ${kind} did not happen`, error);
    return null;
  }
  await announce(client, guild, { kind, targetId: target.id, moderatorId: client.user.id, reason: note, durationMs, caseNo });
  return caseNo;
}

/**
 * Fire the escalation step whose threshold equals the current count of
 * active warnings, unless the member is exempt or that step already fired
 * inside the warning window (so voiding and re-adding a warning cannot
 * trigger the same step twice).
 */
async function escalate(client, guild, target) {
  if (exemptFromEscalation(guild.id, target)) return null;
  const count = activeWarnings(guild.id, target.id);
  const rule = escalationRules(guild.id).find((row) => row.warns === count);
  if (!rule) return null;
  const marker = `[escalation] Reached ${count} active warning${count === 1 ? '' : 's'}`;
  const already = db().prepare(`SELECT 1 FROM cases WHERE guild_id = ? AND user_id = ? AND moderator_id = ? AND reason = ? AND status = 'applied' AND created_at >= ? LIMIT 1`)
    .get(guild.id, target.id, client.user.id, marker, Date.now() - warnWindowMs(guild.id));
  if (already) return null;
  return systemAction({ client, guild, target, kind: rule.action, durationMs: rule.duration_ms, reason: `Reached ${count} active warning${count === 1 ? '' : 's'}`, source: 'escalation' });
}

/* ------------------------------------------------------------------ jobs */

mod.job('moderation.unban', async ({ guildId, userId, caseNo }, { client }) => {
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return;
  const original = getCase(guildId, caseNo);
  if (original && (original.status === STATUS.VOIDED || !original.active)) return;
  const banned = await guild.bans.fetch(userId).catch(() => null);
  if (banned) {
    const reason = `Temporary ban #${caseNo} expired`;
    const newCase = await withCase({ guildId, kind: 'unban', userId, moderatorId: client.user.id, reason, relatedCase: caseNo }, async () => {
      await guild.bans.remove(userId, reason);
      return userId;
    });
    await announce(client, guild, { kind: 'unban', targetId: userId, moderatorId: client.user.id, reason, caseNo: newCase });
  }
  db().prepare('UPDATE cases SET active = 0, updated_at = ? WHERE guild_id = ? AND case_no = ?').run(Date.now(), guildId, caseNo);
  caseEvent(guildId, caseNo, { actorId: client.user.id, type: 'expired', note: banned ? 'Ban lifted automatically' : 'Ban was already lifted' });
});

module.exports = {
  STATUS,
  ban,
  softban,
  kick,
  timeout,
  untimeout,
  warn,
  unwarn,
  unban,
  nickname,
  clear,
  slowmode,
  lockChannel,
  unlockChannel,
  profile,
  history,
  historyCount,
  recent,
  stuckCases,
  recordCase,
  openCase,
  withCase,
  getCase,
  caseHistory,
  setReason,
  voidCase,
  activeWarnings,
  escalationRules,
  setEscalation,
  removeEscalation,
  systemAction,
  escalate,
  describeFailure,
  manifest: mod.manifest,
};
