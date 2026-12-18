'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../src/db/migrations/025_ticket_inactivity_window');
const { DatabaseSync } = require('node:sqlite');

test('ticket inactivity migration updates only the previous 6.0.3 defaults', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE guild_settings (guild_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER, PRIMARY KEY(guild_id, key));
    INSERT INTO guild_settings VALUES
      ('old-default', 'ticket.inactivity.warningHours', '23', 1),
      ('old-default', 'ticket.inactivity.closeHours', '1', 1),
      ('custom', 'ticket.inactivity.warningHours', '18', 1),
      ('custom', 'ticket.inactivity.closeHours', '3', 1);`);
  migration.up(db);
  const value = (guild, key) => db.prepare('SELECT value FROM guild_settings WHERE guild_id = ? AND key = ?').get(guild, key).value;
  assert.equal(value('old-default', 'ticket.inactivity.warningHours'), '24');
  assert.equal(value('old-default', 'ticket.inactivity.closeHours'), '12');
  assert.equal(value('custom', 'ticket.inactivity.warningHours'), '18');
  assert.equal(value('custom', 'ticket.inactivity.closeHours'), '3');
  assert.doesNotThrow(() => migration.up(db));
  db.close();
});
