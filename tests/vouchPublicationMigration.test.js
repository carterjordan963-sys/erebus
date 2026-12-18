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

function runBeforePublication(database) {
  for (const migration of migrations) {
    if (migration.id === '015_vouch_publication') break;
    migration.up(database);
  }
}

test('vouch publication migration adds independent public message pointers without losing reviews', () => {
  const database = new DatabaseSync(':memory:');
  runBeforePublication(database);
  database.prepare(`
    INSERT INTO vouches (guild_id, channel_id, message_id, author_id, target_id, experience, body, status, rating, created_at)
    VALUES ('g1', 'review-channel', 'review-message', 'u1', 'staff1', 'Support', 'Helpful service', 'approved', 5, 100)
  `).run();

  migrations.find((item) => item.id === '015_vouch_publication').up(database);
  const preserved = database.prepare('SELECT guild_id, channel_id, message_id, status, rating, published_channel_id, published_message_id FROM vouches').get();
  assert.deepEqual({ ...preserved }, {
    guild_id: 'g1', channel_id: 'review-channel', message_id: 'review-message', status: 'approved', rating: 5,
    published_channel_id: null, published_message_id: null,
  });
  const names = new Set(database.prepare('PRAGMA table_info(vouches)').all().map((row) => row.name));
  assert.ok(names.has('published_channel_id'));
  assert.ok(names.has('published_message_id'));
  assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  database.close();
});
