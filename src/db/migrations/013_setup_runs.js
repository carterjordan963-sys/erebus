'use strict';

module.exports = {
  id: '013_setup_runs',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS setup_runs (
        id TEXT PRIMARY KEY,
        guild_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        plan TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'planned',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        applied_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_setup_runs_guild ON setup_runs (guild_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_setup_runs_expiry ON setup_runs (status, expires_at);
    `);
  },
};
