'use strict';

/**
 * Confirmation sessions.
 *
 * A high-impact action (panic lockdown, restore, bulk change) is previewed
 * first. The preview's Confirm button carries only an opaque session id.
 * Confirming checks that the same person, in the same server, is confirming
 * the same action on the same target, before the session is consumed — once.
 * Every refusal names its exact reason.
 */
const crypto = require('node:crypto');
const { db } = require('../db/connection');
const { UserError } = require('./errors');

const DEFAULT_TTL = 5 * 60_000;
const MIN_TTL = 10_000;
const MAX_TTL = 60 * 60_000;

const REASONS = Object.freeze({
  missing: 'This confirmation is no longer valid. Start the action again.',
  used: 'This confirmation has already been used.',
  expired: 'This confirmation expired. Start the action again to see a fresh preview.',
  user: 'Only the person who opened this preview can confirm it.',
  guild: 'This confirmation belongs to a different server.',
  action: 'This confirmation is for a different action.',
  target: 'The target changed after the preview. Start the action again.',
});

function decode(row) {
  if (!row) return null;
  let payload = {};
  try { payload = JSON.parse(row.payload || '{}'); } catch { payload = {}; }
  return { ...row, payload };
}

function create({ guildId = null, userId, action, target = null, payload = {}, ttlMs = DEFAULT_TTL }) {
  if (!userId || !action) throw new TypeError('A confirmation session needs a user and an action.');
  const id = crypto.randomBytes(9).toString('base64url');
  const now = Date.now();
  const ttl = Math.min(MAX_TTL, Math.max(MIN_TTL, Number(ttlMs) || DEFAULT_TTL));
  db().prepare(`INSERT INTO interaction_sessions (id, guild_id, user_id, action, target, payload, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, guildId == null ? null : String(guildId), String(userId), String(action),
      target == null ? null : String(target), JSON.stringify(payload ?? {}), now, now + ttl);
  return id;
}

function get(id) {
  return decode(db().prepare('SELECT * FROM interaction_sessions WHERE id = ?').get(String(id || '')));
}

function problemWith(row, expect = {}, now = Date.now()) {
  if (!row) return 'missing';
  if (row.used_at) return 'used';
  if (Number(row.expires_at) <= now) return 'expired';
  if (expect.userId !== undefined && String(row.user_id) !== String(expect.userId)) return 'user';
  if (expect.guildId !== undefined && (row.guild_id ?? null) !== (expect.guildId == null ? null : String(expect.guildId))) return 'guild';
  if (expect.action !== undefined && row.action !== String(expect.action)) return 'action';
  if (expect.target !== undefined && (row.target ?? null) !== (expect.target == null ? null : String(expect.target))) return 'target';
  return null;
}

/** Check without consuming (used to re-render a preview). */
function inspect(id, expect = {}) {
  const row = get(id);
  const reason = problemWith(row, expect);
  return { ok: !reason, reason, message: reason ? REASONS[reason] : null, session: row };
}

/** Validate and consume atomically; throws a UserError naming the reason. */
function consume(id, expect = {}) {
  const now = Date.now();
  const row = get(id);
  const reason = problemWith(row, expect, now);
  if (reason) throw new UserError(REASONS[reason], { code: `SESSION_${reason.toUpperCase()}` });
  const changed = db().prepare('UPDATE interaction_sessions SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?')
    .run(now, row.id, now).changes;
  if (changed !== 1) throw new UserError(REASONS.used, { code: 'SESSION_USED' });
  return { ...row, used_at: now };
}

function cancel(id, userId) {
  return db().prepare('UPDATE interaction_sessions SET used_at = ? WHERE id = ? AND user_id = ? AND used_at IS NULL')
    .run(Date.now(), String(id), String(userId)).changes === 1;
}

/** Expired and used sessions are kept one hour so late clicks get a precise reason. */
function purge(now = Date.now()) {
  const cutoff = now - 60 * 60_000;
  return db().prepare('DELETE FROM interaction_sessions WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)')
    .run(cutoff, cutoff).changes;
}

module.exports = { create, get, inspect, consume, cancel, purge, REASONS, DEFAULT_TTL };
