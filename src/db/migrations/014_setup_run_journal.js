'use strict';

module.exports = {
  id: '014_setup_run_journal',
  up(db) {
    const columns = new Set(db.prepare('PRAGMA table_info(setup_runs)').all().map((row) => row.name));
    if (!columns.has('last_step')) db.exec('ALTER TABLE setup_runs ADD COLUMN last_step TEXT');
    if (!columns.has('report_json')) db.exec('ALTER TABLE setup_runs ADD COLUMN report_json TEXT');
    if (!columns.has('last_error')) db.exec('ALTER TABLE setup_runs ADD COLUMN last_error TEXT');
    db.exec(`
      CREATE TABLE IF NOT EXISTS setup_run_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        setup_run_id TEXT NOT NULL,
        guild_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        step TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        FOREIGN KEY (setup_run_id) REFERENCES setup_runs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_setup_run_events_run ON setup_run_events (setup_run_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_setup_run_events_guild ON setup_run_events (guild_id, created_at DESC);
    `);
    // Preserve visibility of pre-journal setup attempts. We cannot reconstruct
    // their individual actions, so label them explicitly instead of guessing.
    db.exec(`
      INSERT INTO setup_run_events (setup_run_id, guild_id, event_type, step, details_json, created_at)
      SELECT r.id, r.guild_id, 'legacy_imported',
        'Pre-4.4.2 run; individual operation history was not recorded', '{}', r.created_at
      FROM setup_runs r
      WHERE NOT EXISTS (
        SELECT 1 FROM setup_run_events e WHERE e.setup_run_id = r.id
      );
    `);
    db.exec(`
      UPDATE setup_runs
      SET last_step = 'Pre-4.4.2 run; individual operation history was not recorded'
      WHERE last_step IS NULL
        AND status IN ('planned', 'applying', 'failed', 'applied', 'cancelled', 'expired');
    `);
  },
};
