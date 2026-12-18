'use strict';

module.exports = {
  id: '026_platform_event_inbox',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS platform_event_inbox (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        received_at TEXT NOT NULL,
        payload_summary TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','notified','failed')),
        notified_at INTEGER,
        last_error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_platform_event_inbox_status
        ON platform_event_inbox (status, received_at);
      CREATE TABLE IF NOT EXISTS platform_integration_state (
        state_key TEXT PRIMARY KEY,
        state_value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  },
};
