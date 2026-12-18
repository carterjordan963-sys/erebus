'use strict';

module.exports = {
  id: '007_automod',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS automod_config (
        guild_id         TEXT PRIMARY KEY,
        enabled          INTEGER NOT NULL DEFAULT 0,
        rules            TEXT NOT NULL DEFAULT '{}',
        exempt_roles     TEXT NOT NULL DEFAULT '[]',
        exempt_channels  TEXT NOT NULL DEFAULT '[]',
        exempt_users     TEXT NOT NULL DEFAULT '[]',
        banned_words     TEXT NOT NULL DEFAULT '[]',
        allowed_domains  TEXT NOT NULL DEFAULT '[]',
        blocked_domains  TEXT NOT NULL DEFAULT '[]',
        min_account_days INTEGER NOT NULL DEFAULT 0,
        updated_at       INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS automod_incidents (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        channel_id TEXT,
        rule       TEXT NOT NULL,
        action     TEXT NOT NULL,
        detail     TEXT NOT NULL DEFAULT '',
        case_no    INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_automod_inc ON automod_incidents (guild_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS warn_escalation (
        guild_id    TEXT NOT NULL,
        warns       INTEGER NOT NULL,
        action      TEXT NOT NULL,
        duration_ms INTEGER,
        PRIMARY KEY (guild_id, warns)
      );
    `);
  },
};
