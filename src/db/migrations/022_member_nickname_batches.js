'use strict';

module.exports = {
  id: '022_member_nickname_batches',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS nickname_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        window_days INTEGER NOT NULL DEFAULT 7,
        status TEXT NOT NULL DEFAULT 'preview',
        total INTEGER NOT NULL DEFAULT 0,
        applied INTEGER NOT NULL DEFAULT 0,
        skipped INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        restored INTEGER NOT NULL DEFAULT 0,
        detail TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        confirmed_at INTEGER,
        completed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_nickname_batches_guild ON nickname_batches(guild_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS nickname_batch_members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_id INTEGER NOT NULL REFERENCES nickname_batches(id) ON DELETE CASCADE,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        proposed_nickname TEXT NOT NULL,
        original_nickname TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        renamed_at INTEGER,
        restored_at INTEGER,
        updated_at INTEGER NOT NULL,
        UNIQUE(batch_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_nickname_batch_members_status ON nickname_batch_members(batch_id, status);
      CREATE INDEX IF NOT EXISTS idx_nickname_batch_members_user ON nickname_batch_members(guild_id, user_id, renamed_at DESC);
    `);
  },
};
