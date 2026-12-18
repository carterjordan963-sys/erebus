'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const migration = require('../src/db/migrations/022_member_nickname_batches');

test('nickname batch migration creates durable job and member snapshot tables safely', () => {
  const db = new DatabaseSync(':memory:');
  migration.up(db);
  migration.up(db);
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name));
  assert.ok(tables.has('nickname_batches'));
  assert.ok(tables.has('nickname_batch_members'));
  const columns = new Set(db.prepare('PRAGMA table_info(nickname_batch_members)').all().map((row) => row.name));
  for (const name of ['user_id', 'proposed_nickname', 'original_nickname', 'status', 'renamed_at', 'restored_at']) assert.ok(columns.has(name));
  db.prepare(`INSERT INTO nickname_batches (guild_id, requested_by, window_days, status, total, created_at) VALUES ('g', 'owner', 7, 'preview', 1, 1)`).run();
  const id = db.prepare('SELECT id FROM nickname_batches').get().id;
  db.prepare(`INSERT INTO nickname_batch_members (batch_id, guild_id, user_id, proposed_nickname, original_nickname, status, updated_at) VALUES (?, 'g', 'u', 'zen', NULL, 'pending', 1)`).run(id);
  assert.equal(db.prepare('SELECT proposed_nickname FROM nickname_batch_members WHERE batch_id=?').get(id).proposed_nickname, 'zen');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
});
