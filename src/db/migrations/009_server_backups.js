'use strict';

module.exports = {
  id: '009_server_backups',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS guild_backups (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id    TEXT NOT NULL,
        name        TEXT NOT NULL,
        version     INTEGER NOT NULL DEFAULT 1,
        payload     TEXT NOT NULL,
        sha256      TEXT NOT NULL,
        role_count  INTEGER NOT NULL DEFAULT 0,
        channel_count INTEGER NOT NULL DEFAULT 0,
        created_by  TEXT NOT NULL,
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_guild_backups_recent ON guild_backups (guild_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS guild_backup_restores (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        backup_id   INTEGER NOT NULL,
        guild_id    TEXT NOT NULL,
        actor_id    TEXT NOT NULL,
        result      TEXT NOT NULL,
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_backup_restores_guild ON guild_backup_restores (guild_id, created_at DESC);
    `);
  },
};
