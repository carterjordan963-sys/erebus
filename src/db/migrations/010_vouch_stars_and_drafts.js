'use strict';

module.exports = {
  id: '010_vouch_stars_and_drafts',
  up(db) {
    // Preserve existing vouches without inventing a rating they never supplied.
    db.exec(`
      ALTER TABLE vouches ADD COLUMN rating INTEGER;
      CREATE TABLE IF NOT EXISTS vouch_drafts (
        id         TEXT PRIMARY KEY,
        guild_id   TEXT NOT NULL,
        author_id  TEXT NOT NULL,
        target_id  TEXT NOT NULL,
        rating     INTEGER,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_vouch_drafts_expiry ON vouch_drafts (expires_at);
    `);
  },
};
