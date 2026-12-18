'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const migrationsDir = path.join(__dirname, '..', 'src', 'db', 'migrations');
const migrations = fs.readdirSync(migrationsDir)
  .filter((file) => file.endsWith('.js'))
  .sort()
  .map((file) => require(path.join(migrationsDir, file)));

test('ticket intake migration preserves existing tickets and stores new request details', () => {
  const database = new DatabaseSync(':memory:');
  for (const migration of migrations.filter((item) => item.id !== '011_ticket_intake')) {
    migration.up(database);
  }

  const inserted = database.prepare(`
    INSERT INTO tickets (guild_id, channel_id, opener_id, category, subject, status, priority, created_at)
    VALUES ('guild-a', 'channel-a', 'member-a', 'purchase', 'Existing order question', 'open', 'normal', 1234)
  `).run();

  const migration = migrations.find((item) => item.id === '011_ticket_intake');
  migration.up(database);

  const existing = database.prepare('SELECT * FROM tickets WHERE id = ?').get(inserted.lastInsertRowid);
  assert.equal(existing.subject, 'Existing order question');
  assert.equal(existing.intake_details, null);
  assert.equal(existing.status, 'open');

  database.prepare('UPDATE tickets SET intake_details = ? WHERE id = ?')
    .run('Please check the invoice and delivery status.', inserted.lastInsertRowid);
  assert.equal(
    database.prepare('SELECT intake_details FROM tickets WHERE id = ?').get(inserted.lastInsertRowid).intake_details,
    'Please check the invoice and delivery status.',
  );
  assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  database.close();
});
