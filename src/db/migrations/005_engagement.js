'use strict';

module.exports = {
  id: '005_engagement',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS level_config (
        guild_id         TEXT PRIMARY KEY,
        enabled          INTEGER NOT NULL DEFAULT 1,
        message_xp       INTEGER NOT NULL DEFAULT 15,
        message_cooldown INTEGER NOT NULL DEFAULT 60000,
        voice_xp         INTEGER NOT NULL DEFAULT 8,
        announce_channel TEXT,
        announce         INTEGER NOT NULL DEFAULT 1,
        updated_at       INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS member_levels (
        guild_id        TEXT NOT NULL,
        user_id         TEXT NOT NULL,
        xp              INTEGER NOT NULL DEFAULT 0,
        level           INTEGER NOT NULL DEFAULT 0,
        messages        INTEGER NOT NULL DEFAULT 0,
        voice_minutes   INTEGER NOT NULL DEFAULT 0,
        last_message_at INTEGER NOT NULL DEFAULT 0,
        updated_at      INTEGER NOT NULL,
        PRIMARY KEY (guild_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_levels_board ON member_levels (guild_id, xp DESC);

      CREATE TABLE IF NOT EXISTS level_rewards (
        guild_id TEXT NOT NULL,
        level    INTEGER NOT NULL,
        role_id  TEXT NOT NULL,
        PRIMARY KEY (guild_id, level)
      );

      CREATE TABLE IF NOT EXISTS starboard_config (
        guild_id   TEXT PRIMARY KEY,
        channel_id TEXT,
        emoji      TEXT NOT NULL DEFAULT '⭐',
        threshold  INTEGER NOT NULL DEFAULT 3,
        enabled    INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS starboard_entries (
        guild_id        TEXT NOT NULL,
        message_id      TEXT NOT NULL,
        channel_id      TEXT NOT NULL,
        star_message_id TEXT,
        author_id       TEXT NOT NULL,
        count           INTEGER NOT NULL DEFAULT 0,
        created_at      INTEGER NOT NULL,
        PRIMARY KEY (guild_id, message_id)
      );

      CREATE TABLE IF NOT EXISTS reminders (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT,
        user_id    TEXT NOT NULL,
        channel_id TEXT,
        body       TEXT NOT NULL,
        run_at     INTEGER NOT NULL,
        repeat_ms  INTEGER,
        status     TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders (user_id, status, run_at);

      CREATE TABLE IF NOT EXISTS temp_voice_config (
        guild_id       TEXT PRIMARY KEY,
        hub_channel_id TEXT,
        category_id    TEXT,
        enabled        INTEGER NOT NULL DEFAULT 1,
        updated_at     INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS temp_voice (
        guild_id   TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        owner_id   TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, channel_id)
      );
    `);
  },
};
