'use strict';

module.exports = {
  id: '008_ticket_controls',
  up(db) {
    // These columns extend the existing ticket rows without rewriting or
    // discarding any historical tickets or transcript records.
    db.exec(`
      ALTER TABLE tickets ADD COLUMN message_id TEXT;
      ALTER TABLE tickets ADD COLUMN closed_by TEXT;
      ALTER TABLE tickets ADD COLUMN close_reason TEXT;
      CREATE INDEX IF NOT EXISTS idx_ticket_participants_user ON ticket_participants (user_id, ticket_id);
    `);
  },
};
