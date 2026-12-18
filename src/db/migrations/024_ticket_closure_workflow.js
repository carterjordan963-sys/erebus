'use strict';

module.exports = {
  id: '024_ticket_closure_workflow',
  up(db) {
    const ticketColumns = new Set(db.prepare('PRAGMA table_info(tickets)').all().map((row) => row.name));
    for (const [name, schema] of Object.entries({
      close_intent: 'TEXT',
      inactivity_paused: 'INTEGER NOT NULL DEFAULT 0',
      inactivity_retry_at: 'INTEGER',
      reopened_from: 'INTEGER REFERENCES tickets(id)',
    })) {
      if (!ticketColumns.has(name)) db.exec(`ALTER TABLE tickets ADD COLUMN ${name} ${schema}`);
    }
    const transcriptColumns = new Set(db.prepare('PRAGMA table_info(ticket_transcripts)').all().map((row) => row.name));
    for (const name of ['archive_channel_id', 'archive_message_id']) {
      if (!transcriptColumns.has(name)) db.exec(`ALTER TABLE ticket_transcripts ADD COLUMN ${name} TEXT`);
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS ticket_close_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticket_id INTEGER NOT NULL REFERENCES tickets(id),
        guild_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        requester_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('member', 'staff')),
        reason TEXT,
        created_at INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending'
          CHECK (state IN ('pending', 'resolving', 'approved', 'denied', 'cancelled', 'superseded')),
        resolved_at INTEGER,
        resolved_by TEXT,
        resolution_reason TEXT,
        message_id TEXT,
        notification_failed_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_ticket_single_active_close_request
        ON ticket_close_requests (ticket_id) WHERE state IN ('pending', 'resolving');
      CREATE INDEX IF NOT EXISTS idx_ticket_close_request_history
        ON ticket_close_requests (ticket_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_ticket_reopened_from ON tickets (reopened_from);
    `);
    db.exec(`
      INSERT INTO ticket_close_requests
        (ticket_id, guild_id, channel_id, requester_id, direction, reason, created_at, message_id)
      SELECT t.id, t.guild_id, t.channel_id, COALESCE(t.close_requested_by, t.opener_id),
             CASE WHEN t.close_requested_by IS NULL OR t.close_requested_by = t.opener_id
                  THEN 'member' ELSE 'staff' END,
             t.close_request_reason, t.close_requested_at, t.close_request_message_id
      FROM tickets t
      WHERE t.status IN ('open', 'closing') AND t.close_requested_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM ticket_close_requests r WHERE r.ticket_id = t.id AND r.created_at = t.close_requested_at
        );
    `);
  },
};
