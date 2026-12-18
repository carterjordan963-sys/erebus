'use strict';

module.exports = {
  id: '016_setup_reconciliation',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS setup_managed_overwrites (
        guild_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        original_state TEXT NOT NULL,
        managed_state TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, channel_id, target_id)
      );
      CREATE INDEX IF NOT EXISTS idx_setup_managed_overwrites_guild
        ON setup_managed_overwrites (guild_id, channel_id);

      CREATE TABLE IF NOT EXISTS panel_relocations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        panel_key TEXT NOT NULL,
        old_channel_id TEXT NOT NULL,
        old_message_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (guild_id, panel_key, old_channel_id, old_message_id)
      );
      CREATE INDEX IF NOT EXISTS idx_panel_relocations_lookup
        ON panel_relocations (guild_id, panel_key, id);
    `);
  },
};
