'use strict';

module.exports = {
  id: '003_support',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tickets (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id   TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        opener_id  TEXT NOT NULL,
        category   TEXT NOT NULL,
        subject    TEXT,
        status     TEXT NOT NULL DEFAULT 'open',
        claimed_by TEXT,
        priority   TEXT NOT NULL DEFAULT 'normal',
        created_at INTEGER NOT NULL,
        closed_at  INTEGER,
        UNIQUE (guild_id, channel_id)
      );
      CREATE INDEX IF NOT EXISTS idx_tickets_open ON tickets (guild_id, status, opener_id);

      CREATE TABLE IF NOT EXISTS ticket_participants (
        ticket_id  INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        user_id    TEXT NOT NULL,
        added_by   TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (ticket_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS ticket_notes (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id  INTEGER NOT NULL REFERENCES tickets (id) ON DELETE CASCADE,
        author_id  TEXT NOT NULL,
        body       TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ticket_transcripts (
        ticket_id  INTEGER PRIMARY KEY REFERENCES tickets (id) ON DELETE CASCADE,
        html       TEXT NOT NULL,
        messages   INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS applications (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id    TEXT NOT NULL,
        kind        TEXT NOT NULL,
        user_id     TEXT NOT NULL,
        answers     TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'pending',
        reviewed_by TEXT,
        review_note TEXT,
        channel_id  TEXT,
        message_id  TEXT,
        created_at  INTEGER NOT NULL,
        reviewed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_apps_pending ON applications (guild_id, kind, status);
    `);
  },
};
