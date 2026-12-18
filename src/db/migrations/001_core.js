'use strict';

module.exports = {
  id: '001_core',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS guild_settings (
        guild_id   TEXT NOT NULL,
        key        TEXT NOT NULL,
        value      TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, key)
      );

      CREATE TABLE IF NOT EXISTS panels (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        panel_key  TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        message_id TEXT,
        version    INTEGER NOT NULL DEFAULT 1,
        active     INTEGER NOT NULL DEFAULT 1,
        config     TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (guild_id, panel_key)
      );
      CREATE INDEX IF NOT EXISTS idx_panels_guild ON panels (guild_id, active);

      CREATE TABLE IF NOT EXISTS jobs (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT,
        kind       TEXT NOT NULL,
        run_at     INTEGER NOT NULL,
        payload    TEXT NOT NULL DEFAULT '{}',
        status     TEXT NOT NULL DEFAULT 'pending',
        attempts   INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_due ON jobs (status, run_at);

      CREATE TABLE IF NOT EXISTS action_locks (
        key        TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        kind       TEXT NOT NULL,
        actor_id   TEXT,
        target_id  TEXT,
        channel_id TEXT,
        detail     TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_guild ON audit_log (guild_id, kind, created_at DESC);

      CREATE TABLE IF NOT EXISTS cases (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id     TEXT NOT NULL,
        case_no      INTEGER NOT NULL,
        kind         TEXT NOT NULL,
        user_id      TEXT NOT NULL,
        moderator_id TEXT NOT NULL,
        reason       TEXT,
        duration_ms  INTEGER,
        expires_at   INTEGER,
        active       INTEGER NOT NULL DEFAULT 1,
        created_at   INTEGER NOT NULL,
        UNIQUE (guild_id, case_no)
      );
      CREATE INDEX IF NOT EXISTS idx_cases_user ON cases (guild_id, user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS staff_notes (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        author_id  TEXT NOT NULL,
        body       TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_notes_user ON staff_notes (guild_id, user_id);
    `);
  },
};
