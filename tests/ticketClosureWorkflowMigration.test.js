'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

test('migration preserves 5.3.6 tickets and transcripts, including both kinds of pending request', () => {
  const database = new DatabaseSync(':memory:');
  try {
    database.exec('PRAGMA foreign_keys = ON');
    const pathToMigrations = path.resolve(__dirname, '../src/db/migrations');
    const migrations = fs.readdirSync(pathToMigrations).sort().map((name) => require(path.join(pathToMigrations, name)));
    // Build the 5.3.6 schema (everything before 024), insert 5.3.6 rows, then apply 024 and
    // every later migration (025_platform_foundation in 6.0) twice to prove they are idempotent.
    const split = migrations.findIndex((migration) => migration.id === '024_ticket_closure_workflow');
    assert.ok(split > 0, '024_ticket_closure_workflow is shipped');
    const later = migrations.slice(split);
    assert.ok(later.some((migration) => migration.id === '025_platform_foundation'));
    for (const migration of migrations.slice(0, split)) migration.up(database);
    const latest = { up: (db) => { for (const migration of later) migration.up(db); } };
    database.exec(`
      INSERT INTO tickets (id, guild_id, channel_id, opener_id, category, status, created_at,
        close_requested_at, close_requested_by, close_request_message_id, close_request_reason)
      VALUES (1, 'g', 'c1', 'opener', 'general', 'open', 1, 2, 'staff', 'notice', 'Resolved'),
        (2, 'g', 'c2', 'opener', 'general', 'open', 1, 3, 'opener', NULL, NULL),
        (3, 'g', 'c3', 'opener', 'general', 'closed', 1, NULL, NULL, NULL, NULL);
      INSERT INTO ticket_transcripts (ticket_id, html, messages, created_at) VALUES (3, 'saved HTML', 7, 9);
    `);
    latest.up(database);
    latest.up(database);
    const requests = database.prepare(`
      SELECT ticket_id, requester_id, direction, reason, message_id, state FROM ticket_close_requests ORDER BY ticket_id
    `).all().map((row) => ({ ...row }));
    assert.deepEqual(requests, [
      { ticket_id: 1, requester_id: 'staff', direction: 'staff', reason: 'Resolved', message_id: 'notice', state: 'pending' },
      { ticket_id: 2, requester_id: 'opener', direction: 'member', reason: null, message_id: null, state: 'pending' },
    ]);
    assert.equal(database.prepare('SELECT html FROM ticket_transcripts WHERE ticket_id = 3').get().html, 'saved HTML');
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM tickets').get().n, 3);
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(database.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    database.close();
  }
});
