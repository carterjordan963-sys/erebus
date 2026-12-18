'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const migration = require('../src/db/migrations/019_support_experience');

function createDatabase() {
  const database = new DatabaseSync(':memory:');
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE tickets (
      id INTEGER PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      opener_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      priority TEXT NOT NULL DEFAULT 'normal',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE suggestions (
      id INTEGER PRIMARY KEY,
      guild_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
    );
    INSERT INTO tickets (id, guild_id, channel_id, opener_id, status, created_at)
      VALUES (1, 'guild-1', 'channel-1', 'member-1', 'closed', 1000);
  `);
  return database;
}

test('support migration adds ticket response and SLA tracking fields', () => {
  const database = createDatabase();
  migration.up(database);
  const columns = new Set(database.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
  for (const name of ['first_response_at', 'last_activity_at', 'sla_due_at', 'sla_alerted_at']) {
    assert.equal(columns.has(name), true, `${name} should exist`);
  }
  database.close();
});

test('support migration adds staff response to suggestion records', () => {
  const database = createDatabase();
  migration.up(database);
  const columns = new Set(database.prepare('PRAGMA table_info(suggestions)').all().map((row) => row.name));
  assert.equal(columns.has('staff_response'), true);
  database.close();
});

test('support articles and reply templates are stored per guild and can be archived', () => {
  const database = createDatabase();
  migration.up(database);
  const now = 2000;
  database.prepare(`INSERT INTO support_articles (guild_id, slug, title, body, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run('guild-1', 'order-status', 'Check an order', 'Open your private purchase ticket to check its current state.', now, now);
  database.prepare(`INSERT INTO support_macros (guild_id, slug, title, body, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run('guild-1', 'welcome-buyer', 'Welcome buyer', 'Hello {user}, ticket #{ticket} is being reviewed by {staff}.', now, now);
  assert.equal(database.prepare('SELECT title FROM support_articles WHERE guild_id = ? AND slug = ?').get('guild-1', 'order-status').title, 'Check an order');
  assert.match(database.prepare('SELECT body FROM support_macros WHERE guild_id = ? AND slug = ?').get('guild-1', 'welcome-buyer').body, /\{ticket\}/);
  database.prepare('UPDATE support_articles SET active = 0 WHERE guild_id = ? AND slug = ?').run('guild-1', 'order-status');
  assert.equal(database.prepare('SELECT active FROM support_articles WHERE guild_id = ? AND slug = ?').get('guild-1', 'order-status').active, 0);
  database.close();
});

test('ticket feedback accepts one 1–5 score and preserves the ticket record', () => {
  const database = createDatabase();
  migration.up(database);
  database.prepare(`INSERT INTO ticket_feedback (ticket_id, guild_id, user_id, rating, created_at)
    VALUES (?, ?, ?, ?, ?)`).run(1, 'guild-1', 'member-1', 5, 3000);
  assert.equal(database.prepare('SELECT rating FROM ticket_feedback WHERE ticket_id = ?').get(1).rating, 5);
  assert.throws(() => database.prepare(`INSERT INTO ticket_feedback (ticket_id, guild_id, user_id, rating, created_at)
    VALUES (?, ?, ?, ?, ?)`).run(1, 'guild-1', 'member-1', 6, 3001));
  assert.equal(database.prepare('SELECT status FROM tickets WHERE id = ?').get(1).status, 'closed');
  database.close();
});

 test('support migration is safe to invoke twice', () => {
  const database = createDatabase();
  migration.up(database);
  assert.doesNotThrow(() => migration.up(database));
  database.close();
});
