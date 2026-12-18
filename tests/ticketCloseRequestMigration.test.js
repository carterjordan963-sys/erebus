'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const migration = require('../src/db/migrations/021_ticket_close_requests');

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tickets (id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, status TEXT NOT NULL);
    CREATE TABLE guild_settings (guild_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER, PRIMARY KEY(guild_id, key));
    INSERT INTO tickets (id, guild_id, status) VALUES (1, 'guild-1', 'open');
    INSERT INTO guild_settings (guild_id, key, value, updated_at) VALUES
      ('guild-1', 'ticket.inactivity.warningHours', '48', 1),
      ('guild-1', 'ticket.inactivity.closeHours', '24', 1),
      ('guild-2', 'ticket.inactivity.warningHours', '12', 1),
      ('guild-2', 'ticket.inactivity.closeHours', '2', 1);
  `);
  return db;
}

test('ticket close-request migration adds request fields and index without removing ticket data', () => {
  const db = database();
  migration.up(db);
  const cols = new Set(db.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
  assert.ok(cols.has('close_requested_at'));
  assert.ok(cols.has('close_requested_by'));
  assert.equal(db.prepare('SELECT status FROM tickets WHERE id = 1').get().status, 'open');
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_tickets_close_request'").get());
  assert.doesNotThrow(() => migration.up(db));
  db.close();
});

test('migration changes only the former built-in 48h plus 24h inactivity defaults to 23h plus 1h', () => {
  const db = database();
  migration.up(db);
  const value = (guild, key) => db.prepare('SELECT value FROM guild_settings WHERE guild_id = ? AND key = ?').get(guild, key).value;
  assert.equal(value('guild-1', 'ticket.inactivity.warningHours'), '23');
  assert.equal(value('guild-1', 'ticket.inactivity.closeHours'), '1');
  assert.equal(value('guild-2', 'ticket.inactivity.warningHours'), '12');
  assert.equal(value('guild-2', 'ticket.inactivity.closeHours'), '2');
  db.close();
});
