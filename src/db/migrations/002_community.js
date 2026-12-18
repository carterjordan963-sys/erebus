'use strict';

module.exports = {
  id: '002_community',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS clips (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id    TEXT NOT NULL,
        channel_id  TEXT NOT NULL,
        message_id  TEXT,
        author_id   TEXT NOT NULL,
        attachment  TEXT NOT NULL,
        description TEXT NOT NULL,
        game        TEXT,
        status      TEXT NOT NULL DEFAULT 'published',
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_clips_guild ON clips (guild_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS giveaways (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id     TEXT NOT NULL,
        channel_id   TEXT NOT NULL,
        message_id   TEXT,
        host_id      TEXT NOT NULL,
        prize        TEXT NOT NULL,
        description  TEXT,
        winners      INTEGER NOT NULL DEFAULT 1,
        ends_at      INTEGER NOT NULL,
        requirements TEXT NOT NULL DEFAULT '{}',
        status       TEXT NOT NULL DEFAULT 'active',
        created_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_giveaways_active ON giveaways (status, ends_at);

      CREATE TABLE IF NOT EXISTS giveaway_entries (
        giveaway_id INTEGER NOT NULL REFERENCES giveaways (id) ON DELETE CASCADE,
        user_id     TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (giveaway_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS giveaway_winners (
        giveaway_id INTEGER NOT NULL REFERENCES giveaways (id) ON DELETE CASCADE,
        user_id     TEXT NOT NULL,
        rerolled    INTEGER NOT NULL DEFAULT 0,
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (giveaway_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS suggestions (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id    TEXT NOT NULL,
        channel_id  TEXT NOT NULL,
        message_id  TEXT,
        author_id   TEXT NOT NULL,
        title       TEXT NOT NULL,
        body        TEXT NOT NULL,
        details     TEXT,
        status      TEXT NOT NULL DEFAULT 'pending',
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_suggestions_guild ON suggestions (guild_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS suggestion_votes (
        suggestion_id INTEGER NOT NULL REFERENCES suggestions (id) ON DELETE CASCADE,
        user_id       TEXT NOT NULL,
        vote          INTEGER NOT NULL,
        created_at    INTEGER NOT NULL,
        PRIMARY KEY (suggestion_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS polls (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        message_id TEXT,
        author_id  TEXT NOT NULL,
        question   TEXT NOT NULL,
        options    TEXT NOT NULL,
        ends_at    INTEGER,
        closed     INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS poll_votes (
        poll_id    INTEGER NOT NULL REFERENCES polls (id) ON DELETE CASCADE,
        user_id    TEXT NOT NULL,
        option     INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (poll_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS vouches (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        message_id TEXT,
        author_id  TEXT NOT NULL,
        target_id  TEXT NOT NULL,
        experience TEXT NOT NULL,
        body       TEXT NOT NULL,
        reference  TEXT,
        status     TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_vouches_target ON vouches (guild_id, target_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS welcome_deliveries (
        guild_id   TEXT NOT NULL,
        user_id    TEXT NOT NULL,
        kind       TEXT NOT NULL,
        message_id TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, user_id, kind)
      );

      CREATE TABLE IF NOT EXISTS verifications (
        guild_id    TEXT NOT NULL,
        user_id     TEXT NOT NULL,
        method      TEXT NOT NULL,
        verified_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS role_menus (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id    TEXT NOT NULL,
        menu_key    TEXT NOT NULL,
        channel_id  TEXT NOT NULL,
        message_id  TEXT,
        title       TEXT NOT NULL,
        description TEXT,
        exclusive   INTEGER NOT NULL DEFAULT 0,
        active      INTEGER NOT NULL DEFAULT 1,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL,
        UNIQUE (guild_id, menu_key)
      );

      CREATE TABLE IF NOT EXISTS role_menu_options (
        menu_id     INTEGER NOT NULL REFERENCES role_menus (id) ON DELETE CASCADE,
        role_id     TEXT NOT NULL,
        label       TEXT NOT NULL,
        description TEXT,
        emoji       TEXT,
        position    INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (menu_id, role_id)
      );
    `);
  },
};
