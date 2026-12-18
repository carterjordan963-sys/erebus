'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const migration = require('../src/db/migrations/020_ticket_inactivity');
const { inactivityTargets } = require('../src/systems/tickets');

const HOUR = 3_600_000;

function createDatabase() {
  const database = new DatabaseSync(':memory:');
  database.exec(`
    CREATE TABLE tickets (
      id INTEGER PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      opener_id TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL,
      last_activity_at INTEGER,
      inactivity_warned_at INTEGER,
      close_requested_at INTEGER,
      inactivity_paused INTEGER NOT NULL DEFAULT 0,
      inactivity_retry_at INTEGER
    );
  `);
  return database;
}

function insert(database, { id, created, last = null, warned = null, status = 'open', guild = 'guild-1', closeRequestedAt = null }) {
  database.prepare(`INSERT INTO tickets (id, guild_id, channel_id, opener_id, status, created_at, last_activity_at, inactivity_warned_at, close_requested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, guild, `channel-${id}`, `member-${id}`, status, created, last, warned, closeRequestedAt);
}

test('inactivity migration adds the warning column and is safe to rerun', () => {
  const database = createDatabase();
  migration.up(database);
  const columns = new Set(database.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
  assert.equal(columns.has('inactivity_warned_at'), true);
  assert.doesNotThrow(() => migration.up(database));
  database.close();
});

test('quiet tickets are staged for warning and re-warn only after fresh activity', () => {
  const database = createDatabase();
  const now = 10_000_000;
  const config = { enabled: true, warningMs: 48 * HOUR, closeMs: 24 * HOUR };
  insert(database, { id: 1, created: now - 100 * HOUR });                          // quiet since creation
  insert(database, { id: 2, created: now - 10 * HOUR });                           // still fresh
  insert(database, { id: 3, created: now - 100 * HOUR, warned: now - 90 * HOUR }); // warned after the last activity: stays quiet
  insert(database, { id: 4, created: now - 100 * HOUR, last: now - 90 * HOUR, warned: now - 95 * HOUR }); // replied after the warning: re-warn
  insert(database, { id: 5, created: now - 100 * HOUR, status: 'closed' });        // closed records are ignored
  insert(database, { id: 6, created: now - 100 * HOUR, closeRequestedAt: now - 90 * HOUR }); // wait for the opener's decision
  const targets = inactivityTargets(database, config, now);
  assert.deepEqual(targets.warn.map((row) => row.id), [1, 4]);
  // Ticket 3 was warned long ago and stayed quiet since, so it also stages for close.
  assert.deepEqual(targets.close.map((row) => row.id), [3]);
  assert.equal(targets.warn.some((row) => row.id === 6), false, 'pending close requests must not enter inactivity warning');
  assert.equal(targets.close.some((row) => row.id === 6), false, "pending close requests must not auto-close without the opener's decision");
  database.close();
});

test('warned tickets close only at the absolute deadline with no new activity', () => {
  const database = createDatabase();
  const now = 10_000_000;
  const config = { enabled: true, warningMs: 48 * HOUR, closeMs: 24 * HOUR };
  insert(database, { id: 1, created: now - 68 * HOUR, warned: now - 20 * HOUR }); // warned, 4 hours before the deadline
  insert(database, { id: 2, created: now - 100 * HOUR, warned: now - 25 * HOUR }); // past the close window: closes
  insert(database, { id: 3, created: now - 100 * HOUR, warned: now - 95 * HOUR, last: now - 50 * HOUR }); // replied since the warning: re-warn, never close
  const targets = inactivityTargets(database, config, now);
  assert.deepEqual(targets.warn.map((row) => row.id), [3]);
  assert.deepEqual(targets.close.map((row) => row.id), [2]);
  database.close();
});

test('a ticket is never staged for a warning and a close in the same sweep', () => {
  const database = createDatabase();
  const now = 10_000_000;
  const config = { enabled: true, warningMs: 48 * HOUR, closeMs: 24 * HOUR };
  for (let id = 1; id <= 6; id += 1) insert(database, { id, created: now - 100 * HOUR, warned: now - 30 * HOUR });
  const targets = inactivityTargets(database, config, now);
  const warnIds = new Set(targets.warn.map((row) => row.id));
  for (const row of targets.close) {
    assert.equal(warnIds.has(row.id), false, `ticket ${row.id} appeared in both stages`);
  }
  database.close();
});

test('guild-scoped inactivity targets do not pick up another guild tickets', () => {
  const database = createDatabase();
  const now = 10_000_000;
  const config = { enabled: true, warningMs: 23 * HOUR, closeMs: HOUR };
  insert(database, { id: 1, created: now - 30 * HOUR, guild: 'guild-1' });
  insert(database, { id: 2, created: now - 30 * HOUR, guild: 'guild-2' });
  const targets = inactivityTargets(database, config, now, 'guild-1');
  assert.deepEqual(targets.warn.map((row) => row.id), [1]);
  database.close();
});

test('disabled configuration warns and closes nothing', () => {
  const database = createDatabase();
  const now = 10_000_000;
  insert(database, { id: 1, created: now - 100 * HOUR, warned: now - 50 * HOUR });
  const targets = inactivityTargets(database, { enabled: false, warningMs: 0, closeMs: HOUR }, now);
  assert.deepEqual(targets.warn, []);
  assert.deepEqual(targets.close, []);
  database.close();
});
