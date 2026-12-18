'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const migration013 = require('../src/db/migrations/013_setup_runs');
const migration014 = require('../src/db/migrations/014_setup_run_journal');

test('setup journal migration preserves legacy setup runs and adds progress events', () => {
  const database = new DatabaseSync(':memory:');
  try {
    migration013.up(database);
    database.prepare(`INSERT INTO setup_runs (id, guild_id, actor_id, plan, status, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run('legacy-run', 'guild-1', 'user-1', '{}', 'failed', 10, 20);

    migration014.up(database);
    const columns = new Set(database.prepare('PRAGMA table_info(setup_runs)').all().map((row) => row.name));
    assert.ok(columns.has('last_step'));
    assert.ok(columns.has('report_json'));
    assert.ok(columns.has('last_error'));

    const legacy = database.prepare('SELECT * FROM setup_runs WHERE id = ?').get('legacy-run');
    assert.equal(legacy.status, 'failed');
    assert.equal(legacy.guild_id, 'guild-1');
    assert.match(legacy.last_step, /Pre-4\.4\.2 run/);
    const imported = database.prepare('SELECT event_type FROM setup_run_events WHERE setup_run_id = ?').get('legacy-run');
    assert.equal(imported.event_type, 'legacy_imported');

    database.prepare(`INSERT INTO setup_run_events
      (setup_run_id, guild_id, event_type, step, details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run('legacy-run', 'guild-1', 'operation_started', 'Creating ticket category', '{}', 30);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM setup_run_events WHERE setup_run_id = ?').get('legacy-run').count, 2);
    migration014.up(database);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM setup_run_events WHERE setup_run_id = ?').get('legacy-run').count, 2);
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally {
    database.close();
  }
});
