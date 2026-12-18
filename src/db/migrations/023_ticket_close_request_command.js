'use strict';

module.exports = {
  id: '023_ticket_close_request_command',
  up(db) {
    const columns = new Set(db.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
    if (!columns.has('close_request_message_id')) db.exec('ALTER TABLE tickets ADD COLUMN close_request_message_id TEXT');
    if (!columns.has('close_request_reason')) db.exec('ALTER TABLE tickets ADD COLUMN close_request_reason TEXT');
    db.exec(`CREATE INDEX IF NOT EXISTS idx_tickets_close_request_message ON tickets (close_request_message_id);`);
  },
};
