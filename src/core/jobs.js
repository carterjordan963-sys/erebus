'use strict';

/**
 * Persistent job scheduler.
 *
 * Jobs live in SQLite (`jobs`), so retries and recovery survive restarts. A
 * row is claimed with a conditional UPDATE before it runs, so a timer firing
 * twice can never execute the same job twice. Failed jobs retry with
 * exponential backoff and stop after MAX_ATTEMPTS; a job whose kind has no
 * handler fails permanently with a precise error instead of looping.
 * Handlers come from module manifests (mod.job), wired by the kernel.
 */
const { db } = require('../db/connection');
const logger = require('./logger');
const context = require('./context');

const handlers = new Map();
let timer = null;
let activeTick = null;
let lastTickAt = null;
const MAX_ATTEMPTS = 5;
const MAX_BATCH = 25;

function validKind(kind) {
  return typeof kind === 'string' && kind.trim() && kind.length <= 100;
}

function register(kind, handler, { module = 'legacy' } = {}) {
  if (!validKind(kind)) throw new TypeError('A valid job kind is required.');
  if (typeof handler !== 'function') throw new TypeError(`Job handler for ${kind} must be a function.`);
  if (handlers.has(kind) && handlers.get(kind).handler !== handler) {
    throw new Error(`Duplicate job handler: ${kind} (${handlers.get(kind).module} and ${module})`);
  }
  handlers.set(kind, { handler, module });
}

function schedule(kind, runAt, payload = {}, { guildId = null } = {}) {
  if (!validKind(kind)) throw new TypeError('A valid job kind is required.');
  const timestamp = Number(runAt);
  if (!Number.isFinite(timestamp) || timestamp <= 0) throw new TypeError('Job runAt must be a positive timestamp.');
  let serialized;
  try {
    serialized = JSON.stringify(payload ?? {});
  } catch (error) {
    throw new TypeError(`Job payload must be JSON-serializable: ${error.message}`);
  }
  if (serialized === undefined) serialized = '{}';
  const now = Date.now();
  const result = db()
    .prepare(`INSERT INTO jobs (guild_id, kind, run_at, payload, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)`)
    .run(guildId == null ? null : String(guildId), kind.trim(), timestamp, serialized, now, now);
  return Number(result.lastInsertRowid);
}

/** Keep exactly one pending job of a recurring kind; returns its id. */
function ensure(kind, runAt, payload = {}, options = {}) {
  const pending = db().prepare(`SELECT id FROM jobs WHERE kind = ? AND status = 'pending' ORDER BY run_at ASC`).all(kind);
  if (pending.length) {
    for (const extra of pending.slice(1)) {
      db().prepare(`UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'pending'`).run(Date.now(), extra.id);
    }
    return pending[0].id;
  }
  return schedule(kind, runAt, payload, options);
}

function cancel(kind, match = {}) {
  if (!match || typeof match !== 'object' || Array.isArray(match)) throw new TypeError('Job match must be an object.');
  const rows = db().prepare(`SELECT id, payload FROM jobs WHERE kind = ? AND status = 'pending'`).all(kind);
  let cancelled = 0;
  for (const row of rows) {
    let payload;
    try {
      payload = JSON.parse(row.payload || '{}');
    } catch {
      db().prepare(`UPDATE jobs SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ? AND status = 'pending'`)
        .run('Invalid JSON payload; cancelled during cleanup.', Date.now(), row.id);
      continue;
    }
    const matches = Object.entries(match).every(([key, value]) => String(payload?.[key]) === String(value));
    if (matches) {
      cancelled += db().prepare(`UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'pending'`)
        .run(Date.now(), row.id).changes;
    }
  }
  return cancelled;
}

function due(limit = MAX_BATCH) {
  const safeLimit = Math.max(1, Math.min(MAX_BATCH, Math.trunc(Number(limit) || MAX_BATCH)));
  return db().prepare(`SELECT * FROM jobs WHERE status = 'pending' AND run_at <= ? ORDER BY run_at ASC LIMIT ?`)
    .all(Date.now(), safeLimit);
}

function claim(id) {
  const now = Date.now();
  return db().prepare(`UPDATE jobs SET status = 'running', locked_at = ?, updated_at = ? WHERE id = ? AND status = 'pending'`)
    .run(now, now, id).changes === 1;
}

function complete(id) {
  db().prepare(`UPDATE jobs SET status = 'done', locked_at = NULL, updated_at = ? WHERE id = ?`).run(Date.now(), id);
}

function fail(id, error, attempts = 0, { terminal = false } = {}) {
  const message = String(error instanceof Error ? error.message : error).slice(0, 1000);
  const current = Number.isFinite(Number(attempts)) ? Math.max(0, Number(attempts)) : 0;
  const next = current + 1;
  const status = terminal || next >= MAX_ATTEMPTS ? 'failed' : 'pending';
  const runAt = Date.now() + Math.min(60_000, 2 ** next * 1000);
  db().prepare(`UPDATE jobs SET status = ?, attempts = ?, last_error = ?, run_at = ?, locked_at = NULL, updated_at = ? WHERE id = ?`)
    .run(status, next, message, runAt, Date.now(), id);
  return status;
}

async function runTick(client) {
  lastTickAt = Date.now();
  for (const job of due()) {
    if (!claim(job.id)) continue;
    const entry = handlers.get(job.kind);
    await context.run({ source: 'job', correlationId: context.newId('job'), guildId: job.guild_id || null }, async () => {
      if (!entry) {
        const error = new Error(`No handler is registered for job kind "${job.kind}".`);
        logger.error(`Job ${job.kind}#${job.id} cannot run`, error);
        fail(job.id, error, job.attempts || 0, { terminal: true });
        return;
      }
      try {
        const payload = JSON.parse(job.payload || '{}');
        await entry.handler(payload, { client, job });
        complete(job.id);
      } catch (error) {
        const status = fail(job.id, error, job.attempts || 0);
        logger[status === 'failed' ? 'error' : 'warn'](`Job ${job.kind}#${job.id} failed (${status === 'failed' ? 'giving up' : 'will retry'})`, error);
      }
    });
  }
}

async function tick(client) {
  if (activeTick) return activeTick;
  activeTick = runTick(client);
  try {
    return await activeTick;
  } finally {
    activeTick = null;
  }
}

function start(client, intervalMs = 15_000) {
  if (timer) return;
  const interval = Math.max(1_000, Math.min(60_000, Number(intervalMs) || 15_000));
  timer = setInterval(() => tick(client).catch((error) => logger.error('Scheduler tick failed', error)), interval);
  timer.unref?.();
  logger.info(`Scheduler started (interval ${interval}ms, ${handlers.size} job kinds)`);
}

/** Stop new ticks and wait for the current batch before the database closes. */
async function stop() {
  if (timer) clearInterval(timer);
  timer = null;
  if (activeTick) await activeTick.catch((error) => logger.error('Scheduler shutdown wait failed', error));
}

/**
 * Reset jobs left 'running' by a crash so they can be retried.
 * At startup nothing can be running yet, so `{ all: true }` resets every
 * running row (a crash just after a claim must not leave a job stuck);
 * otherwise only claims older than `olderThanMs` are treated as abandoned.
 */
function recover({ all = false, olderThanMs = 5 * 60_000 } = {}) {
  const stale = all ? Date.now() + 1 : Date.now() - olderThanMs;
  const result = db()
    .prepare(`UPDATE jobs SET status = 'pending', locked_at = NULL, updated_at = ? WHERE status = 'running' AND (locked_at IS NULL OR locked_at < ?)`)
    .run(Date.now(), stale);
  if (result.changes) logger.warn(`Recovered ${result.changes} interrupted job(s)`);
  return result.changes;
}

/** Counts and recent failures for the diagnostics center. */
function stats() {
  const counts = Object.fromEntries(db().prepare('SELECT status, COUNT(*) AS n FROM jobs GROUP BY status').all().map((row) => [row.status, row.n]));
  const overdue = db().prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status = 'pending' AND run_at < ?`).get(Date.now() - 5 * 60_000).n;
  const failures = db().prepare(`SELECT id, kind, attempts, last_error, updated_at FROM jobs WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 5`).all();
  const unhandled = db().prepare(`SELECT DISTINCT kind FROM jobs WHERE status = 'pending'`).all().map((row) => row.kind).filter((kind) => !handlers.has(kind));
  return { counts, overdue, failures, unhandled, kinds: [...handlers.keys()].sort(), running: Boolean(timer), lastTickAt };
}

module.exports = { register, schedule, ensure, cancel, due, claim, complete, fail, start, stop, tick, recover, stats, handlers, MAX_ATTEMPTS };
