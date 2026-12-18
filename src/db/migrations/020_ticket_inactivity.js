'use strict';

module.exports = {
  id: '020_ticket_inactivity',
  up(db) {
    const columns = new Set(db.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
    if (!columns.has('inactivity_warned_at')) db.exec('ALTER TABLE tickets ADD COLUMN inactivity_warned_at INTEGER');
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_tickets_inactivity
        ON tickets (guild_id, status, last_activity_at, inactivity_warned_at);
    `);
  },
};
