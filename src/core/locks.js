'use strict';

/**
 * Database-backed claims for actions that must never run twice at once
 * (double clicks, duplicate gateway events, overlapping sync runs).
 *
 * Every claim carries its own expiry, so a crash can never block an action
 * forever and a short claim can never purge a longer one held elsewhere
 * (5.x deleted every lock older than the caller's TTL).
 */
const { db } = require('../db/connection');
const { ConflictError } = require('./errors');

const DEFAULT_TTL = 60_000;
const MAX_TTL = 24 * 60 * 60_000;
// Rows written by 5.x have no expiry; they are treated as 10-minute claims.
const LEGACY_TTL = 10 * 60_000;

function ttlOf(value) {
  return Math.max(1_000, Math.min(MAX_TTL, Number(value) || DEFAULT_TTL));
}

function expired(now) {
  return `((expires_at IS NOT NULL AND expires_at <= ${Number(now)}) OR (expires_at IS NULL AND created_at <= ${Number(now - LEGACY_TTL)}))`;
}

function claim(key, ttlMs = DEFAULT_TTL) {
  const id = String(key);
  const now = Date.now();
  const conn = db();
  conn.prepare(`DELETE FROM action_locks WHERE key = ? AND ${expired(now)}`).run(id);
  return conn.prepare('INSERT OR IGNORE INTO action_locks (key, created_at, expires_at) VALUES (?, ?, ?)')
    .run(id, now, now + ttlOf(ttlMs)).changes === 1;
}

function release(key) {
  return db().prepare('DELETE FROM action_locks WHERE key = ?').run(String(key)).changes === 1;
}

function held(key) {
  const row = db().prepare(`SELECT key FROM action_locks WHERE key = ? AND NOT ${expired(Date.now())}`).get(String(key));
  return Boolean(row);
}

/** Run fn while holding the claim; refuse with a clear message when busy. */
async function withLock(key, fn, { ttlMs = 120_000, busyMessage } = {}) {
  if (!claim(key, ttlMs)) {
    throw new ConflictError(busyMessage || 'That action is already running. Wait for it to finish, then try again.');
  }
  try {
    return await fn();
  } finally {
    release(key);
  }
}

function purge() {
  return db().prepare(`DELETE FROM action_locks WHERE ${expired(Date.now())}`).run().changes;
}

function active(prefix = '') {
  return db().prepare(`SELECT key, created_at, expires_at FROM action_locks WHERE key LIKE ? AND NOT ${expired(Date.now())} ORDER BY created_at`)
    .all(`${String(prefix).replace(/[%_]/g, '')}%`);
}

module.exports = { claim, release, held, withLock, purge, active, DEFAULT_TTL };
