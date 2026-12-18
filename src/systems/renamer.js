'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('renamer');

const { PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const interactions = require('../core/interactions');
const audit = require('../services/audit');
const logger = require('../core/logger');
const { staffRoles, adminRoles, UserError } = require('../services/permissions');
const { generateUniqueHandles } = require('../utils/nicknameHandles');

const DAY = 86_400_000;
const THROTTLE_MS = 350;
const WORKERS = new Map();

/** Bulk nickname jobs need the Staff Manager tier (the same rule as the /rename policy). */
function isAuthorized(member, guild) {
  if (!member || !guild) return false;
  const authz = require('../security/authz');
  return authz.has(member, guild, 'manager');
}

function ensureAuthorized(interaction) {
  if (!isAuthorized(interaction.member, interaction.guild, interaction.user.id)) {
    throw new UserError('Bulk nickname jobs need the Staff Manager tier or higher.');
  }
}

function securityExemptRoleIds(guildId) {
  const row = db().prepare('SELECT quarantine_role FROM security_config WHERE guild_id = ?').get(guildId);
  return row?.quarantine_role ? new Set([String(row.quarantine_role)]) : new Set();
}

function staffRoleSet(guild) {
  return new Set([...staffRoles(guild.id, guild), ...adminRoles(guild.id)].map(String));
}

function raidFlaggedMemberIds(guildId, since = Date.now() - 7 * DAY) {
  const rows = db().prepare(
    `SELECT detail FROM security_incidents WHERE guild_id = ? AND kind = 'raid' AND created_at >= ?`,
  ).all(guildId, since);
  const ids = new Set();
  for (const row of rows) {
    try {
      const detail = JSON.parse(row.detail || '{}');
      for (const id of Array.isArray(detail.users) ? detail.users : []) ids.add(String(id));
    } catch { /* malformed historical incident detail is ignored */ }
  }
  return ids;
}

function getJob(id, guildId) {
  return db().prepare('SELECT * FROM nickname_batches WHERE id = ? AND guild_id = ?').get(Number(id), String(guildId));
}

function buttonRow(jobId, mode = 'apply') {
  const row = new ActionRowBuilder();
  if (mode === 'apply') {
    row.addComponents(
      new ButtonBuilder().setCustomId(interactions.cid('rename', 'apply', jobId)).setLabel('Apply nicknames').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(interactions.cid('rename', 'cancel', jobId)).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    );
  } else {
    row.addComponents(
      new ButtonBuilder().setCustomId(interactions.cid('rename', 'restore', jobId)).setLabel('Restore original names').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(interactions.cid('rename', 'cancel', jobId)).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
    );
  }
  return row;
}

function previewEmbed({ id: jobId, days, candidates, skipped }) {
  const sample = candidates.slice(0, 12).map((entry) => {
    const current = String(entry.current || entry.username).replace(/[\\`*_~|>]/g, '\\$&');
    return `**${current}** → **${entry.proposed}**`;
  });
  const more = candidates.length > 12 ? `\n…and ${candidates.length - 12} more.` : '';
  return embeds.info({
    section: 'MEMBER NICKNAMES',
    title: 'Recent member nickname preview',
    description: `This preview covers non-bot Discord user accounts that joined in the last **${days} day(s)**. Discord bot accounts, members flagged in recorded anti-raid incidents, configured quarantine members, and staff are excluded.\n\n**No nicknames have been changed yet.**`,
    fields: [
      { name: 'Eligible', value: String(candidates.length), inline: true },
      { name: 'Skipped', value: `${skipped.total}\nBots ${skipped.bots} · Raid review ${skipped.raidReview} · Quarantined ${skipped.quarantine} · Staff ${skipped.staff} · Hierarchy ${skipped.hierarchy}`, inline: true },
      { name: 'Unique handles', value: 'Lowercase · 3–8 letters · no numbers', inline: true },
      { name: 'Examples', value: `${sample.join('\n') || 'No eligible members found.'}${more}` },
      { name: 'Important', value: 'This changes server nicknames only, not Discord account usernames. Confirmed bot accounts are left identifiable.' },
      { name: 'Batch', value: `#${jobId}`, inline: true },
    ],
    timestamp: true,
  });
}

async function createPreview({ guild, actorId, days = 7 }) {
  const bot = guild.members.me;
  if (!bot?.permissions.has(PermissionFlagsBits.ManageNicknames)) {
    throw new UserError('EREBUS needs **Manage Nicknames** to rename server members.');
  }
  const allMembers = await guild.members.fetch().catch((error) => {
    throw new UserError(`I could not fetch the full member list. Check the Server Members Intent and try again. (${String(error.message || error).slice(0, 180)})`);
  });
  const cutoff = Date.now() - Number(days) * DAY;
  const reserved = new Set();
  for (const item of allMembers.values()) {
    reserved.add(item.nickname || '');
    reserved.add(item.user?.username || '');
    reserved.add(item.displayName || '');
  }

  const staffIds = staffRoleSet(guild);
  const quarantineIds = securityExemptRoleIds(guild.id);
  const raidFlagged = raidFlaggedMemberIds(guild.id, cutoff);
  const candidates = [];
  const skipped = { total: 0, bots: 0, quarantine: 0, raidReview: 0, staff: 0, owner: 0, hierarchy: 0, old: 0 };

  for (const member of allMembers.values()) {
    if (!member.joinedTimestamp || member.joinedTimestamp < cutoff) { skipped.old += 1; continue; }
    if (member.user.bot) { skipped.bots += 1; skipped.total += 1; continue; }
    if (raidFlagged.has(member.id)) { skipped.raidReview += 1; skipped.total += 1; continue; }
    if (member.id === guild.ownerId) { skipped.owner += 1; skipped.total += 1; continue; }
    if ([...quarantineIds].some((id) => member.roles.cache.has(id))) { skipped.quarantine += 1; skipped.total += 1; continue; }
    if ([...staffIds].some((id) => member.roles.cache.has(id))) { skipped.staff += 1; skipped.total += 1; continue; }
    if (!member.manageable) { skipped.hierarchy += 1; skipped.total += 1; continue; }
    candidates.push({ member, current: member.nickname || member.user.username, username: member.user.username });
  }

  const handles = generateUniqueHandles(candidates.length, reserved);
  const prepared = candidates.map((entry, index) => ({ ...entry, proposed: handles[index] }));
  const now = Date.now();
  const result = db().prepare(
    `INSERT INTO nickname_batches (guild_id, requested_by, window_days, status, total, skipped, detail, created_at)
     VALUES (?, ?, ?, 'preview', ?, ?, ?, ?)`,
  ).run(guild.id, actorId, days, prepared.length, skipped.total, JSON.stringify({ skipped }), now);
  const batchId = Number(result.lastInsertRowid);
  const insert = db().prepare(
    `INSERT INTO nickname_batch_members (batch_id, guild_id, user_id, proposed_nickname, original_nickname, status, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
  );
  const tx = db().transaction(() => {
    for (const entry of prepared) insert.run(batchId, guild.id, entry.member.id, entry.proposed, entry.member.nickname ?? null, now);
  });
  tx();

  return { id: batchId, candidates: prepared, skipped, days };
}

function summarize(jobId, guildId) {
  const job = getJob(jobId, guildId);
  if (!job) return null;
  const counts = db().prepare(
    `SELECT status, COUNT(*) AS n FROM nickname_batch_members WHERE batch_id = ? GROUP BY status`,
  ).all(Number(jobId));
  const byStatus = Object.fromEntries(counts.map((row) => [row.status, row.n]));
  return { job, counts: byStatus };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function applyBatch(client, jobId, actorId, onProgress = async () => {}) {
  const job = db().prepare('SELECT * FROM nickname_batches WHERE id = ?').get(Number(jobId));
  const guild = job ? client.guilds.cache.get(job.guild_id) || await client.guilds.fetch(job.guild_id).catch(() => null) : null;
  if (!job || !guild) throw new Error('Nickname batch or guild was not found.');
  if (job.status !== 'preview' && job.status !== 'running') throw new Error(`This batch is ${job.status} and cannot be applied.`);
  const bot = guild.members.me;
  if (!bot?.permissions.has(PermissionFlagsBits.ManageNicknames)) throw new Error('EREBUS is missing Manage Nicknames.');
  if (job.status === 'preview') {
    db().prepare(`UPDATE nickname_batches SET status = 'running', confirmed_at = ? WHERE id = ? AND status = 'preview'`).run(Date.now(), jobId);
  }

  let processed = 0;
  const rows = db().prepare(`SELECT * FROM nickname_batch_members WHERE batch_id = ? AND status IN ('pending','applying') ORDER BY id`).all(jobId);
  for (const row of rows) {
    const freshJob = getJob(jobId, guild.id);
    if (!freshJob || freshJob.status === 'cancelled') break;
    const member = guild.members.cache.get(row.user_id) || await guild.members.fetch(row.user_id).catch(() => null);
    if (!member) {
      db().prepare(`UPDATE nickname_batch_members SET status='skipped', error='Member is no longer in the server.', updated_at=? WHERE id=?`).run(Date.now(), row.id);
      processed += 1;
      continue;
    }
    const quarantineIds = securityExemptRoleIds(guild.id);
    const currentStaffIds = staffRoleSet(guild);
    const raidFlagged = raidFlaggedMemberIds(guild.id, Number(job.created_at) - Number(job.window_days) * DAY);
    const isQuarantined = [...quarantineIds].some((id) => member.roles.cache.has(id));
    const isStaff = [...currentStaffIds].some((id) => member.roles.cache.has(id));
    if (member.user.bot || member.id === guild.ownerId || raidFlagged.has(member.id) || isQuarantined || isStaff || !member.manageable) {
      const reason = member.user.bot ? 'Discord bot accounts are excluded.' : member.id === guild.ownerId ? 'Guild owner is protected.' : raidFlagged.has(member.id) ? 'Member is included in a recorded anti-raid incident and requires review.' : isQuarantined ? 'Member entered the configured quarantine role after preview.' : isStaff ? 'Member gained a staff role after preview.' : 'Member is above the bot role hierarchy.';
      db().prepare(`UPDATE nickname_batch_members SET status='skipped', error=?, updated_at=? WHERE id=?`).run(reason, Date.now(), row.id);
      processed += 1;
      continue;
    }
    const current = member.nickname;
    if (row.status === 'applying' && current === row.proposed_nickname) {
      db().prepare(`UPDATE nickname_batch_members SET status='applied', renamed_at=COALESCE(renamed_at, ?), updated_at=? WHERE id=?`).run(Date.now(), Date.now(), row.id);
      processed += 1;
      continue;
    }
    if ((row.status === 'pending' && current !== row.original_nickname)
      || (row.status === 'applying' && current !== row.original_nickname && current !== row.proposed_nickname)) {
      db().prepare(`UPDATE nickname_batch_members SET status='skipped', error='Member nickname changed after preview or during recovery; preserved the newer value.', updated_at=? WHERE id=?`).run(Date.now(), row.id);
      processed += 1;
      continue;
    }
    const original = row.original_nickname;
    db().prepare(`UPDATE nickname_batch_members SET status='applying', original_nickname=?, error=NULL, updated_at=? WHERE id=?`).run(original, Date.now(), row.id);
    try {
      await member.setNickname(row.proposed_nickname, `EREBUS recent-member nickname batch #${jobId} approved by ${actorId}`);
      db().prepare(`UPDATE nickname_batch_members SET status='applied', renamed_at=?, updated_at=? WHERE id=?`).run(Date.now(), Date.now(), row.id);
      try { audit.record({ guildId: guild.id, kind: 'member.nickname_change', actorId, targetId: member.id, detail: { batchId: jobId, previousNickname: original, nickname: row.proposed_nickname } }); } catch (auditError) { logger.warn('Per-member nickname audit record failed', auditError); }
    } catch (error) {
      db().prepare(`UPDATE nickname_batch_members SET status='failed', error=?, updated_at=? WHERE id=?`).run(String(error.message || error).slice(0, 500), Date.now(), row.id);
    }
    processed += 1;
    if (processed % 25 === 0) await onProgress(processed, rows.length).catch(() => {});
    await sleep(THROTTLE_MS);
  }

  const counts = db().prepare(`SELECT status, COUNT(*) AS n FROM nickname_batch_members WHERE batch_id=? GROUP BY status`).all(jobId);
  const map = Object.fromEntries(counts.map((row) => [row.status, row.n]));
  const pending = Number(map.pending || 0) + Number(map.applying || 0);
  const failed = Number(map.failed || 0);
  const initialDetail = safeDetail(job.detail);
  const initiallySkipped = Number(initialDetail?.skipped?.total || 0);
  const skipped = initiallySkipped + Number(map.skipped || 0);
  const applied = Number(map.applied || 0);
  const finalStatus = pending ? 'running' : failed || skipped ? 'partial' : 'completed';
  db().prepare(`UPDATE nickname_batches SET status=?, applied=?, skipped=?, failed=?, completed_at=? WHERE id=?`)
    .run(finalStatus, applied, skipped, failed, pending ? null : Date.now(), jobId);
  await audit.emit(client, {
    guildId: guild.id,
    kind: 'member.nickname_batch',
    actorId,
    detail: { batchId: jobId, applied, skipped, failed, status: finalStatus },
    embed: embeds.log({
      title: 'Recent-member nickname batch',
      description: `Batch #${jobId} · ${finalStatus}`,
      fields: [
        { name: 'Applied', value: String(applied), inline: true },
        { name: 'Skipped', value: String(skipped), inline: true },
        { name: 'Failed', value: String(failed), inline: true },
        { name: 'Operator', value: `<@${actorId}>`, inline: true },
      ],
    }),
  }).catch((error) => logger.warn('Nickname batch audit failed', error));
  return { status: finalStatus, applied, skipped, failed, total: job.total };
}

async function restoreBatch(client, jobId, actorId, onProgress = async () => {}) {
  const initial = db().prepare('SELECT * FROM nickname_batches WHERE id = ?').get(Number(jobId));
  if (!initial) throw new Error('Nickname batch not found.');
  const guild = client.guilds.cache.get(initial.guild_id) || await client.guilds.fetch(initial.guild_id).catch(() => null);
  if (!guild) throw new Error('Guild is unavailable.');
  const rows = db().prepare(`SELECT * FROM nickname_batch_members WHERE batch_id = ? AND status = 'applied' ORDER BY id`).all(jobId);
  let restored = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of rows) {
    const member = guild.members.cache.get(row.user_id) || await guild.members.fetch(row.user_id).catch(() => null);
    if (!member || !member.manageable || member.nickname !== row.proposed_nickname) {
      skipped += 1;
      db().prepare(`UPDATE nickname_batch_members SET error=?, updated_at=? WHERE id=?`).run(!member ? 'Member left the server.' : !member.manageable ? 'Member is no longer manageable.' : 'Nickname was changed after EREBUS applied it; preserved the newer value.', Date.now(), row.id);
      continue;
    }
    try {
      await member.setNickname(row.original_nickname || null, `EREBUS restore nickname batch #${jobId} approved by ${actorId}`);
      db().prepare(`UPDATE nickname_batch_members SET status='restored', restored_at=?, updated_at=?, error=NULL WHERE id=?`).run(Date.now(), Date.now(), row.id);
      try { audit.record({ guildId: guild.id, kind: 'member.nickname_restore', actorId, targetId: member.id, detail: { batchId: jobId, restoredNickname: row.original_nickname, replacedHandle: row.proposed_nickname } }); } catch (auditError) { logger.warn('Per-member nickname restore audit record failed', auditError); }
      restored += 1;
    } catch (error) {
      failed += 1;
      db().prepare(`UPDATE nickname_batch_members SET error=?, updated_at=? WHERE id=?`).run(String(error.message || error).slice(0, 500), Date.now(), row.id);
    }
    if ((restored + skipped + failed) % 25 === 0) await onProgress(restored + skipped + failed, rows.length).catch(() => {});
    await sleep(THROTTLE_MS);
  }
  db().prepare(`UPDATE nickname_batches SET restored=?, detail=?, completed_at=? WHERE id=?`)
    .run(restored, JSON.stringify({ ...(safeDetail(initial.detail)), restoreSkipped: skipped, restoreFailed: failed }), Date.now(), jobId);
  await audit.emit(client, {
    guildId: guild.id,
    kind: 'member.nickname_restore',
    actorId,
    detail: { batchId: jobId, restored, skipped, failed },
    embed: embeds.log({ title: 'Nickname batch restored', description: `Batch #${jobId}`, fields: [
      { name: 'Restored', value: String(restored), inline: true },
      { name: 'Skipped', value: String(skipped), inline: true },
      { name: 'Failed', value: String(failed), inline: true },
    ] }),
  }).catch((error) => logger.warn('Nickname restore audit failed', error));
  return { restored, skipped, failed, total: rows.length };
}

function safeDetail(value) {
  try { return JSON.parse(value || '{}'); } catch { return {}; }
}

function statusEmbed(summary) {
  const { job, counts } = summary;
  return embeds.info({
    section: 'MEMBER NICKNAMES',
    title: `Nickname batch #${job.id}`,
    description: `Status: **${job.status}** · Window: **${job.window_days} days**`,
    fields: [
      { name: 'Applied', value: String(counts.applied || 0), inline: true },
      { name: 'Pending', value: String(counts.pending || 0), inline: true },
      { name: 'Failed', value: String(counts.failed || 0), inline: true },
      { name: 'Skipped', value: String(job.skipped || 0), inline: true },
      { name: 'Restored', value: String(counts.restored || 0), inline: true },
    ],
    timestamp: true,
  });
}

mod.button('rename', 'apply', async ({ interaction, args }) => {
  ensureAuthorized(interaction);
  const jobId = Number(args[0]);
  const job = getJob(jobId, interaction.guildId);
  if (!job || job.status !== 'preview') throw new UserError('That preview is no longer available. Run `/rename all` again.');
  if (job.requested_by !== interaction.user.id && interaction.user.id !== interaction.guild.ownerId) throw new UserError('Only the operator who created this preview or the server owner can apply it.');
  await interaction.update({ embeds: [embeds.warning(`Nickname batch **#${jobId}** is starting. EREBUS will update eligible human accounts in rate-limited batches. You can check progress with /rename status.`)], components: [] });
  try {
    const result = await applyBatch(interaction.client, jobId, interaction.user.id, async (done, total) => {
      await interaction.editReply({ embeds: [embeds.info({ title: 'Nickname batch in progress', description: `Batch **#${jobId}**\nProcessed **${done.toLocaleString()} / ${total.toLocaleString()}** candidates. Use /rename status job_id:${jobId} for the latest saved status.` })], components: [] });
    });
    await interaction.editReply({ embeds: [embeds.success(`Batch **#${jobId}** finished. Applied **${result.applied}**, skipped **${result.skipped}**, failed **${result.failed}**. Status: **${result.status}**.`, 'Nickname batch complete')], components: [] });
  } catch (error) {
    logger.error(`Nickname batch ${jobId} failed`, error);
    await interaction.followUp({ embeds: [embeds.error(`Batch **#${jobId}** stopped. Progress is saved; use /rename status and contact the owner before retrying. ${String(error.message || error).slice(0, 250)}`)], ephemeral: true }).catch(() => {});
  }
});

mod.button('rename', 'cancel', async ({ interaction, args }) => {
  ensureAuthorized(interaction);
  const jobId = Number(args[0]);
  const job = getJob(jobId, interaction.guildId);
  if (!job || !['preview', 'completed', 'partial'].includes(job.status)) throw new UserError('That action can no longer be cancelled.');
  if (job.requested_by !== interaction.user.id && interaction.user.id !== interaction.guild.ownerId) throw new UserError('Only the operator who created this batch or the server owner can cancel it.');
  if (job.status === 'preview') {
    db().prepare(`UPDATE nickname_batches SET status='cancelled', completed_at=? WHERE id=? AND status='preview'`).run(Date.now(), jobId);
    db().prepare(`UPDATE nickname_batch_members SET status='cancelled', updated_at=? WHERE batch_id=? AND status='pending'`).run(Date.now(), jobId);
    return interaction.update({ embeds: [embeds.warning(`Nickname batch **#${jobId}** was cancelled. No member nicknames were changed.`)], components: [] });
  }
  return interaction.update({ embeds: [embeds.warning(`Nickname restoration for batch **#${jobId}** was cancelled. No nicknames were restored.`)], components: [] });
});

mod.button('rename', 'restore', async ({ interaction, args }) => {
  ensureAuthorized(interaction);
  const jobId = Number(args[0]);
  const job = getJob(jobId, interaction.guildId);
  if (!job || !['completed', 'partial'].includes(job.status)) throw new UserError('That batch has no completed changes to restore.');
  if (job.requested_by !== interaction.user.id && interaction.user.id !== interaction.guild.ownerId) throw new UserError('Only the operator who created this batch or the server owner can restore it.');
  const rows = db().prepare(`SELECT COUNT(*) AS n FROM nickname_batch_members WHERE batch_id=? AND status='applied'`).get(jobId).n;
  await interaction.update({ embeds: [embeds.warning(`Restoring original server nicknames for up to **${rows}** members from batch **#${jobId}**. Members whose nicknames were changed afterward will be skipped.`)], components: [] });
  const result = await restoreBatch(interaction.client, jobId, interaction.user.id, async (done, total) => {
    await interaction.editReply({ embeds: [embeds.info({ title: 'Nickname restore in progress', description: `Restored workflow: **${done.toLocaleString()} / ${total.toLocaleString()}**` })] });
  });
  return interaction.editReply({ embeds: [embeds.success(`Restored **${result.restored}**, skipped **${result.skipped}**, failed **${result.failed}**.`, 'Nickname restore complete')] });
});

async function recover(client) {
  const running = db().prepare(`SELECT id, guild_id, requested_by FROM nickname_batches WHERE status='running' ORDER BY id`).all();
  for (const job of running) {
    if (WORKERS.has(job.id)) continue;
    const promise = applyBatch(client, job.id, job.requested_by).catch((error) => logger.error(`Could not recover nickname batch ${job.id}`, error)).finally(() => WORKERS.delete(job.id));
    WORKERS.set(job.id, promise);
  }
}

module.exports = { createPreview, summarize, previewEmbed, statusEmbed, buttonRow, applyBatch, restoreBatch, recover, isAuthorized };

mod.onReady((client) => recover(client), { label: 'renamer:recover', order: 30 });

module.exports.manifest = mod.manifest;
