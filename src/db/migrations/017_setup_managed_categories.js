'use strict';

module.exports = {
  id: '017_setup_managed_categories',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS setup_managed_categories (
        guild_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        category_key TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, channel_id)
      );
      CREATE INDEX IF NOT EXISTS idx_setup_managed_categories_guild
        ON setup_managed_categories (guild_id, category_key);
    `);
  },
};
