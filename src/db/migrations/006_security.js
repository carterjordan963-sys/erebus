'use strict';

module.exports = {
  id: '006_security',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS security_config (
        guild_id         TEXT PRIMARY KEY,
        antiraid         INTEGER NOT NULL DEFAULT 1,
        raid_threshold   INTEGER NOT NULL DEFAULT 8,
        raid_window_ms   INTEGER NOT NULL DEFAULT 60000,
        raid_action      TEXT NOT NULL DEFAULT 'alert',
        antinuke         INTEGER NOT NULL DEFAULT 1,
        nuke_threshold   INTEGER NOT NULL DEFAULT 5,
        nuke_window_ms   INTEGER NOT NULL DEFAULT 60000,
        quarantine_role  TEXT,
        panic            INTEGER NOT NULL DEFAULT 0,
        updated_at       INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS security_incidents (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        kind       TEXT NOT NULL,
        severity   TEXT NOT NULL DEFAULT 'medium',
        actor_id   TEXT,
        action     TEXT,
        detail     TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_incidents ON security_incidents (guild_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS lockdown_channels (
        guild_id  TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        previous  TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, channel_id)
      );

      CREATE TABLE IF NOT EXISTS automations (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id    TEXT NOT NULL,
        name        TEXT NOT NULL,
        trigger     TEXT NOT NULL,
        conditions  TEXT NOT NULL DEFAULT '{}',
        actions     TEXT NOT NULL DEFAULT '[]',
        cooldown_ms INTEGER NOT NULL DEFAULT 60000,
        enabled     INTEGER NOT NULL DEFAULT 1,
        runs        INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL,
        UNIQUE (guild_id, name)
      );

      CREATE TABLE IF NOT EXISTS automation_runs (
        automation_id INTEGER NOT NULL REFERENCES automations (id) ON DELETE CASCADE,
        subject_id    TEXT NOT NULL,
        created_at    INTEGER NOT NULL,
        PRIMARY KEY (automation_id, subject_id)
      );

      CREATE TABLE IF NOT EXISTS custom_commands (
        guild_id   TEXT NOT NULL,
        name       TEXT NOT NULL,
        body       TEXT NOT NULL,
        restricted INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, name)
      );

      CREATE TABLE IF NOT EXISTS autoresponders (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        trigger    TEXT NOT NULL,
        body       TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (guild_id, trigger)
      );
    `);
  },
};
