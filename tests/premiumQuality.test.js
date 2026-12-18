'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { drawWinners } = require('../src/utils/giveawayDraw');
const { claimAutomationRun } = require('../src/utils/automationCooldown');

const migrationsDir = path.join(__dirname, '..', 'src', 'db', 'migrations');
const migrations = fs.readdirSync(migrationsDir)
  .filter((file) => file.endsWith('.js'))
  .sort()
  .map((file) => require(path.join(migrationsDir, file)));

test('giveaway draw is unique, excludes reroll winners, and never exceeds eligible entries', () => {
  const entries = Array.from({ length: 40 }, (_, i) => `member-${i}`);
  const excluded = new Set(['member-0', 'member-1']);
  const winners = drawWinners(entries, 8, excluded);
  assert.equal(winners.length, 8);
  assert.equal(new Set(winners).size, 8);
  assert.ok(winners.every((id) => entries.includes(id) && !excluded.has(id)));
  const shortDraw = drawWinners(['one', 'two'], 5);
  assert.equal(shortDraw.length, 2);
  assert.deepEqual(new Set(shortDraw), new Set(['one', 'two']));
  assert.deepEqual(drawWinners(['one', 'two'], 2, new Set(['one', 'two'])), []);
});

test('automation cooldown uses the configured interval and is isolated per subject', () => {
  const database = new DatabaseSync(':memory:');
  database.exec(`CREATE TABLE automation_runs (automation_id INTEGER NOT NULL, subject_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (automation_id, subject_id));`);
  assert.equal(claimAutomationRun(database, 1, 'member-a', 60_000, 100_000), true);
  assert.equal(claimAutomationRun(database, 1, 'member-a', 60_000, 159_999), false);
  assert.equal(claimAutomationRun(database, 1, 'member-a', 60_000, 160_000), true);
  assert.equal(claimAutomationRun(database, 1, 'member-b', 60_000, 160_001), true);
  assert.equal(claimAutomationRun(database, 1, 'member-a', 0, 160_002), true);
  assert.equal(claimAutomationRun(database, 1, 'member-a', 0, 160_003), true);
  database.close();
});

test('ticket participant migration preserves legacy records and supports permission snapshots', () => {
  const database = new DatabaseSync(':memory:');
  for (const migration of migrations.filter((entry) => entry.id !== '012_ticket_participant_overwrites')) migration.up(database);
  const ticket = database.prepare(`INSERT INTO tickets (guild_id, channel_id, opener_id, category, status, priority, created_at) VALUES ('g', 'c', 'op', 'general', 'open', 'normal', 1)`).run();
  database.prepare(`INSERT INTO ticket_participants (ticket_id, user_id, added_by, created_at) VALUES (?, 'legacy-user', 'staff', 2)`).run(ticket.lastInsertRowid);
  const migration = migrations.find((entry) => entry.id === '012_ticket_participant_overwrites');
  migration.up(database);
  const legacy = database.prepare('SELECT previous_overwrite FROM ticket_participants WHERE user_id = ?').get('legacy-user');
  assert.equal(legacy.previous_overwrite, null);
  const snapshot = JSON.stringify({ exists: true, allow: '1024', deny: '0' });
  database.prepare('INSERT INTO ticket_participants (ticket_id, user_id, added_by, created_at, previous_overwrite) VALUES (?, ?, ?, ?, ?)')
    .run(ticket.lastInsertRowid, 'new-user', 'staff', 3, snapshot);
  assert.equal(database.prepare('SELECT previous_overwrite FROM ticket_participants WHERE user_id = ?').get('new-user').previous_overwrite, snapshot);
  assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  database.close();
});

test('personal reminders do not contain a public-channel fallback', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'systems', 'reminders.js'), 'utf8');
  assert.match(source, /Reminders are personal/);
  assert.doesNotMatch(source, /channels\.fetch\(String\(row\.channel_id\)\)/);
  assert.match(source, /delivered \? 'done' : 'failed'/);
});
