'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('reminders');

const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const scheduler = require('../services/scheduler');
const logger = require('../core/logger');

/**
 * Reminders are jobs, not timers: the scheduler row survives a restart and the
 * claim guard means a reminder is delivered once even if two ticks overlap.
 */
function create({ guildId = null, userId, body, runAt, repeatMs = null }) {
  const result = db()
    .prepare(
      `INSERT INTO reminders (guild_id, user_id, body, run_at, repeat_ms, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .run(guildId, userId, body, Number(runAt), repeatMs ? Number(repeatMs) : null, Date.now());
  scheduler.schedule('reminder.fire', Number(runAt), { id: Number(result.lastInsertRowid) }, { guildId });
  return Number(result.lastInsertRowid);
}

function list(userId, { includeDone = false } = {}) {
  return db()
    .prepare(
      `SELECT * FROM reminders WHERE user_id = ?${includeDone ? '' : ` AND status = 'pending'`} ORDER BY run_at ASC LIMIT 25`,
    )
    .all(userId);
}

function cancel(id, userId) {
  return (
    db()
      .prepare(`UPDATE reminders SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending'`)
      .run(id, userId).changes > 0
  );
}

async function fire(payload, { client }) {
  const row = db().prepare('SELECT * FROM reminders WHERE id = ?').get(payload.id);
  if (!row || row.status !== 'pending') return;

  const user = await client.users.fetch(row.user_id).catch(() => null);
  const embed = embeds.info({
    section: 'REMINDERS',
    title: 'REMINDER',
    description: row.body,
    footerNote: row.guild_id ? 'REMINDERS • FROM A SERVER' : 'REMINDERS',
  });

  // Reminders are personal. If DMs are closed, never fall back to posting
  // private reminder text in the channel where the command was created.
  const delivered = user
    ? await user.send({ embeds: [embed], allowedMentions: { parse: [] } }).then(() => true).catch(() => false)
    : false;

  if (row.repeat_ms) {
    const next = Date.now() + Number(row.repeat_ms);
    db().prepare('UPDATE reminders SET run_at = ? WHERE id = ?').run(next, row.id);
    scheduler.schedule('reminder.fire', next, { id: row.id }, { guildId: row.guild_id });
    return;
  }

  db().prepare(`UPDATE reminders SET status = ? WHERE id = ?`).run(delivered ? 'done' : 'failed', row.id);
  if (!delivered) logger.warn(`Reminder #${row.id} could not be delivered privately; the member may have DMs disabled or unavailable.`);
}

mod.job('reminder.fire', fire);

module.exports = { create, list, cancel, fire };

module.exports.manifest = mod.manifest;
