'use strict';

module.exports = {
  id: '019_support_experience',
  up(db) {
    const columns = new Set(db.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
    const additions = {
      first_response_at: 'INTEGER',
      last_activity_at: 'INTEGER',
      sla_due_at: 'INTEGER',
      sla_alerted_at: 'INTEGER',
    };
    for (const [name, type] of Object.entries(additions)) {
      if (!columns.has(name)) db.exec(`ALTER TABLE tickets ADD COLUMN ${name} ${type}`);
    }

    const suggestionColumns = new Set(db.prepare('PRAGMA table_info(suggestions)').all().map((row) => row.name));
    if (!suggestionColumns.has('staff_response')) db.exec('ALTER TABLE suggestions ADD COLUMN staff_response TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS support_articles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        tags TEXT NOT NULL DEFAULT '[]',
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (guild_id, slug)
      );
      CREATE INDEX IF NOT EXISTS idx_support_articles_active
        ON support_articles (guild_id, active, title);

      CREATE TABLE IF NOT EXISTS support_macros (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (guild_id, slug)
      );
      CREATE INDEX IF NOT EXISTS idx_support_macros_active
        ON support_macros (guild_id, active, title);

      CREATE TABLE IF NOT EXISTS ticket_feedback (
        ticket_id INTEGER PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ticket_feedback_guild
        ON ticket_feedback (guild_id, created_at DESC);
    `);
  },
};
