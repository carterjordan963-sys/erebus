'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, close, db, migrate } = require('../src/db/connection');
const lifecycle = require('../src/systems/ticketLifecycle');
const HOUR = 3_600_000;
const now = 30 * HOUR;

test.beforeEach(() => {
  const database = connect(':memory:');
  migrate();
  database.prepare(`INSERT INTO tickets (id, guild_id, channel_id, opener_id, category, status, created_at, last_activity_at)
    VALUES (1, 'guild-1', 'channel-1', 'member-1', 'general', 'open', ?, ?)`).run(now - 24 * HOUR, now - 24 * HOUR);
});
test.afterEach(() => close());

const ticket = () => db().prepare('SELECT * FROM tickets WHERE id = 1').get();
const start = { actorId: 'staff-1', reason: 'Resolved', now };
const request = () => lifecycle.createRequest(db(), ticket(), {
  actorId: 'member-1', direction: 'member', now, reason: 'Resolved',
}).request;

test('ticket close lock allows one closer and rejects a simultaneous second close', () => {
  assert.equal(lifecycle.beginClose(db(), 1, start), true);
  assert.equal(lifecycle.beginClose(db(), 1, start), false);
  assert.equal(ticket().status, 'closing');
  assert.equal(lifecycle.rollbackClose(db(), 1), true);
  assert.equal(ticket().status, 'open');
});

test('an unrelated manual close supersedes the active request and clears the ticket projection', () => {
  request();
  assert.equal(lifecycle.completeClose(db(), 1, start.actorId, start.reason, now), false);
  assert.equal(lifecycle.beginClose(db(), 1, start), true);
  assert.equal(lifecycle.completeClose(db(), 1, start.actorId, start.reason, now), true);
  assert.equal(ticket().status, 'closed');
  assert.equal(ticket().close_requested_at, null);
  assert.equal(db().prepare('SELECT state FROM ticket_close_requests WHERE ticket_id = 1').get().state, 'superseded');
  assert.equal(lifecycle.rollbackClose(db(), 1), false);
});

test('cancel and approve can each win, and a stale approval cannot claim a new request', () => {
  const first = request();
  const cancel = { state: 'cancelled', actorId: 'member-1', reason: null, now };
  assert.equal(lifecycle.resolveRequest(db(), ticket(), first.id, cancel), true);
  const second = request();
  assert.notEqual(first.id, second.id);
  assert.equal(lifecycle.beginClose(db(), 1, { ...start, requestId: first.id }), false);
  assert.equal(lifecycle.beginClose(db(), 1, { ...start, requestId: second.id }), true);
  assert.equal(lifecycle.resolveRequest(db(), ticket(), second.id, cancel), false);
  assert.equal(lifecycle.completeClose(db(), 1, start.actorId, start.reason, now + 1), true);
  assert.equal(db().prepare('SELECT state FROM ticket_close_requests WHERE id = ?').get(second.id).state, 'approved');
});

test('auto-close requires a warning, the absolute deadline and no active request or pause', () => {
  const automatic = { warningMs: 24 * HOUR, closeMs: 12 * HOUR, now, reason: 'Inactive' };
  assert.equal(lifecycle.beginInactivityClose(db(), 1, automatic), false);
  const warningAt = now - 12 * HOUR;
  db().prepare('UPDATE tickets SET inactivity_warned_at = ?, inactivity_paused = 1 WHERE id = 1').run(warningAt);
  assert.equal(lifecycle.beginInactivityClose(db(), 1, automatic), false);
  db().exec('UPDATE tickets SET inactivity_paused = 0 WHERE id = 1');
  const pending = request();
  assert.equal(lifecycle.beginInactivityClose(db(), 1, automatic), false);
  assert.equal(lifecycle.resolveRequest(db(), ticket(), pending.id, { state: 'cancelled', actorId: 'member-1', reason: null, now }), true);
  db().prepare('UPDATE tickets SET last_activity_at = ?, inactivity_warned_at = ? WHERE id = 1').run(now - 24 * HOUR, warningAt);
  assert.equal(lifecycle.beginInactivityClose(db(), 1, automatic), true);
  assert.equal(lifecycle.canDeleteInactiveTicket(db(), 1, warningAt, now, 12 * HOUR), true);
  db().prepare('UPDATE tickets SET last_activity_at = ?, inactivity_warned_at = NULL WHERE id = 1').run(now);
  assert.equal(lifecycle.canDeleteInactiveTicket(db(), 1, warningAt, now, 12 * HOUR), false);
});
