'use strict';

module.exports = {
  id: '025_ticket_inactivity_window',
  up(db) {
    const ticketTable = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tickets'`).get();
    if (ticketTable) {
      const columns = new Set(db.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
      if (!columns.has('inactivity_warning_message_id')) {
        db.exec('ALTER TABLE tickets ADD COLUMN inactivity_warning_message_id TEXT');
      }
    }
    const hasSettings = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'guild_settings'`).get();
    if (!hasSettings) return;
    const now = Date.now();
    // 6.0.3's built-in defaults were 23h + 1h. Change only those exact stored
    // values; every other customized warning/close duration remains untouched.
    db.prepare(`UPDATE guild_settings SET value = '24', updated_at = ?
      WHERE key = 'ticket.inactivity.warningHours' AND value = '23'`).run(now);
    db.prepare(`UPDATE guild_settings SET value = '12', updated_at = ?
      WHERE key = 'ticket.inactivity.closeHours' AND value = '1'`).run(now);
  },
};
