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

test('vouch rating migration preserves existing reviews and adds draft storage', () => {
  const database = new DatabaseSync(':memory:');
  for (const migration of migrations.filter((item) => item.id !== '010_vouch_stars_and_drafts')) {
    migration.up(database);
  }

  database.prepare(`
    INSERT INTO vouches (guild_id, channel_id, author_id, target_id, experience, body, status, created_at)
    VALUES ('guild-a', 'channel-a', 'author-a', 'staff-a', 'Support', 'Helpful service', 'approved', 100)
  `).run();

  const next = migrations.find((item) => item.id === '010_vouch_stars_and_drafts');
  next.up(database);

  const preserved = database.prepare('SELECT guild_id, author_id, target_id, body, rating FROM vouches').get();
  assert.deepEqual({ ...preserved }, {
    guild_id: 'guild-a', author_id: 'author-a', target_id: 'staff-a', body: 'Helpful service', rating: null,
  });
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'vouch_drafts'").get());
  assert.ok(database.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_vouch_drafts_expiry'").get());
  database.close();
});

test('migrating the supplied 3.8 schema adds star ratings without dropping existing tables', () => {
  const database = new DatabaseSync(':memory:');
  for (const migration of migrations.filter((item) => !['008_ticket_controls', '009_server_backups', '010_vouch_stars_and_drafts'].includes(item.id))) {
    migration.up(database);
  }
  const before = database.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get().n;
  for (const id of ['008_ticket_controls', '009_server_backups', '010_vouch_stars_and_drafts']) {
    migrations.find((item) => item.id === id).up(database);
  }
  const after = database.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get().n;
  assert.equal(after, before + 3);
  assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  database.close();
});
