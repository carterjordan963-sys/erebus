'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const migration = require('../src/db/migrations/023_ticket_close_request_command');

test('command-based closure request migration adds message and reason fields without changing existing records', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tickets (id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, status TEXT NOT NULL,
      close_requested_at INTEGER, close_requested_by TEXT);
    INSERT INTO tickets (id, guild_id, status, close_requested_at, close_requested_by)
      VALUES (1, 'guild-1', 'open', 123, 'staff-1');
  `);
  migration.up(db);
  const cols = new Set(db.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
  assert.ok(cols.has('close_request_message_id'));
  assert.ok(cols.has('close_request_reason'));
  assert.deepEqual({ ...db.prepare('SELECT status, close_requested_at, close_requested_by FROM tickets WHERE id = 1').get() },
    { status: 'open', close_requested_at: 123, close_requested_by: 'staff-1' });
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_tickets_close_request_message'").get());
  assert.doesNotThrow(() => migration.up(db));
  db.close();
});
