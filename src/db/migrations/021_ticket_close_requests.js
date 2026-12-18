'use strict';

module.exports = {
  id: '021_ticket_close_requests',
  up(db) {
    const columns = new Set(db.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
    if (!columns.has('close_requested_at')) db.exec('ALTER TABLE tickets ADD COLUMN close_requested_at INTEGER');
    if (!columns.has('close_requested_by')) db.exec('ALTER TABLE tickets ADD COLUMN close_requested_by TEXT');
    db.exec(`CREATE INDEX IF NOT EXISTS idx_tickets_close_request ON tickets (guild_id, status, close_requested_at);`);
    // Convert only the prior built-in 48h + 24h defaults. Custom choices stay intact.
    const hasSettings = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'guild_settings'`).get();
    if (hasSettings) {
      db.prepare(`UPDATE guild_settings SET value = '23', updated_at = ? WHERE key = 'ticket.inactivity.warningHours' AND value = '48'`).run(Date.now());
      db.prepare(`UPDATE guild_settings SET value = '1', updated_at = ? WHERE key = 'ticket.inactivity.closeHours' AND value = '24'`).run(Date.now());
    }
  },
};
