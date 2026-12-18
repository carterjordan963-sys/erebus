'use strict';

const { record } = require('../services/audit');

const RETRY_MS = 15 * 60_000;

function activeRequest(database, ticketId) {
  return database.prepare(`
    SELECT * FROM ticket_close_requests WHERE ticket_id = ? AND state IN ('pending', 'resolving')
  `).get(ticketId);
}

function ticketEvent(database, ticket, event, { actorId, reason, prior, next, requestId, at, ...detail }) {
  record({
    guildId: ticket.guild_id,
    kind: 'ticket',
    channelId: ticket.channel_id,
    targetId: ticket.opener_id,
    actorId,
    at,
    detail: { action: event, ticketId: ticket.id, requestId, reason, prior, next, outcome: 'recorded', ...detail },
  }, database);
}

function createRequest(database, ticket, { actorId, direction, reason, now = Date.now() }) {
  return database.transaction(() => {
    const existing = activeRequest(database, ticket.id);
    if (existing) return { request: existing, created: false };
    const result = database.prepare(`
      INSERT INTO ticket_close_requests (ticket_id, guild_id, channel_id, requester_id, direction, reason, created_at)
      SELECT id, guild_id, channel_id, ?, ?, ?, ? FROM tickets WHERE id = ? AND status = 'open'
    `).run(actorId, direction, reason, now, ticket.id);
    if (result.changes !== 1) return { request: null, created: false };
    database.prepare(`
      UPDATE tickets SET close_requested_at = ?, close_requested_by = ?, close_request_reason = ?,
        close_request_message_id = NULL WHERE id = ?
    `).run(now, actorId, reason, ticket.id);
    const request = activeRequest(database, ticket.id);
    ticketEvent(database, ticket, 'ticket.close_request.created', {
      actorId, reason, prior: null, next: 'pending', requestId: request.id, direction, at: now,
    });
    return { request, created: true };
  })();
}

function noteNotification(database, request, messageId, now = Date.now()) {
  return database.transaction(() => {
    const changed = database.prepare(`
      UPDATE ticket_close_requests SET message_id = COALESCE(?, message_id), notification_failed_at = ?
      WHERE id = ? AND ticket_id = ? AND state IN ('pending', 'resolving')
    `).run(messageId, messageId ? null : now, request.id, request.ticket_id).changes;
    if (changed && messageId) {
      database.prepare('UPDATE tickets SET close_request_message_id = ? WHERE id = ?')
        .run(messageId, request.ticket_id);
    }
    return changed === 1;
  })();
}

function resolveRequest(database, ticket, requestId, { state, actorId, reason, now = Date.now() }) {
  if (state !== 'cancelled' && state !== 'denied') throw new TypeError('Invalid close request resolution');
  return database.transaction(() => {
    const changed = database.prepare(`
      UPDATE ticket_close_requests SET state = ?, resolved_at = ?, resolved_by = ?, resolution_reason = ?
      WHERE id = ? AND ticket_id = ? AND state = 'pending'
        AND EXISTS (SELECT 1 FROM tickets WHERE id = ? AND status = 'open')
    `).run(state, now, actorId, reason, requestId, ticket.id, ticket.id).changes;
    if (!changed) return false;
    database.prepare(`
      UPDATE tickets SET close_requested_at = NULL, close_requested_by = NULL,
        close_request_reason = NULL, close_request_message_id = NULL, inactivity_warned_at = NULL,
        inactivity_warning_message_id = NULL, inactivity_retry_at = NULL,
        last_activity_at = MAX(COALESCE(last_activity_at, created_at), ?)
      WHERE id = ?
    `).run(now, ticket.id);
    ticketEvent(database, ticket, `ticket.close_request.${state}`, {
      actorId, reason, prior: 'pending', next: state, requestId, at: now,
    });
    return true;
  })();
}

function beginClose(database, ticketId, { actorId, reason, kind = 'manual', requestId = null, now = Date.now() }) {
  return database.transaction(() => {
    if (requestId !== null) {
      const matched = database.prepare(`
        SELECT 1 FROM ticket_close_requests WHERE id = ? AND ticket_id = ? AND state = 'pending'
      `).get(requestId, ticketId);
      if (!matched) return false;
    }
    const changed = database.prepare(`
      UPDATE tickets SET status = 'closing', close_intent = ? WHERE id = ? AND status = 'open'
    `).run(JSON.stringify({ actorId, reason, kind, requestId, startedAt: now }), ticketId).changes;
    if (changed && requestId !== null) {
      database.prepare("UPDATE ticket_close_requests SET state = 'resolving' WHERE id = ?").run(requestId);
    }
    return changed === 1;
  })();
}

function beginInactivityClose(database, ticketId, { closeMs, reason, now = Date.now() }) {
  return database.prepare(`
    UPDATE tickets SET status = 'closing', close_intent = ?
    WHERE id = ? AND status = 'open' AND close_requested_at IS NULL AND inactivity_paused = 0
      AND (inactivity_retry_at IS NULL OR inactivity_retry_at <= ?)
      AND inactivity_warned_at IS NOT NULL
      AND inactivity_warned_at > COALESCE(last_activity_at, created_at)
      AND inactivity_warned_at <= ?
  `).run(JSON.stringify({ actorId: 'system', reason, kind: 'automatic', startedAt: now }),
    ticketId, now, now - closeMs).changes === 1;
}

function canDeleteInactiveTicket(database, ticketId, warningAt, now, closeMs) {
  return Boolean(database.prepare(`
    SELECT 1 FROM tickets WHERE id = ? AND status = 'closing' AND inactivity_paused = 0
      AND close_requested_at IS NULL AND inactivity_warned_at = ?
      AND inactivity_warned_at > COALESCE(last_activity_at, created_at)
      AND inactivity_warned_at <= ?
  `).get(ticketId, warningAt, now - closeMs));
}

function closeIntent(ticket) {
  return ticket?.close_intent ? JSON.parse(ticket.close_intent) : null;
}

function rollbackClose(database, ticketId, retryAt = null) {
  return database.transaction(() => {
    const changed = database.prepare(`
      UPDATE tickets SET status = 'open', close_intent = NULL, inactivity_retry_at = ?
      WHERE id = ? AND status = 'closing'
    `).run(retryAt, ticketId).changes;
    if (changed) {
      database.prepare("UPDATE ticket_close_requests SET state = 'pending' WHERE ticket_id = ? AND state = 'resolving'")
        .run(ticketId);
    }
    return changed === 1;
  })();
}

function completeClose(database, ticketId, actorId, reason, closedAt = Date.now()) {
  return database.transaction(() => {
    const ticket = database.prepare("SELECT * FROM tickets WHERE id = ? AND status = 'closing'").get(ticketId);
    if (!ticket) return false;
    const request = activeRequest(database, ticketId);
    const intent = closeIntent(ticket);
    if (request) {
      const state = request.state === 'resolving' && request.id === intent?.requestId ? 'approved' : 'superseded';
      database.prepare(`
        UPDATE ticket_close_requests SET state = ?, resolved_at = ?, resolved_by = ?, resolution_reason = ? WHERE id = ?
      `).run(state, closedAt, actorId, reason, request.id);
      ticketEvent(database, ticket, `ticket.close_request.${state}`, {
        actorId, reason, prior: 'pending', next: state, requestId: request.id, at: closedAt,
      });
    }
    database.prepare(`
      UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = ?, close_reason = ?,
        close_requested_at = NULL, close_requested_by = NULL, close_request_message_id = NULL,
        close_request_reason = NULL, close_intent = NULL, inactivity_warned_at = NULL,
        inactivity_warning_message_id = NULL, inactivity_retry_at = NULL WHERE id = ?
    `).run(closedAt, actorId, reason, ticketId);
    ticketEvent(database, ticket, `ticket.closed.${intent?.kind || 'manual'}`, {
      actorId, reason, prior: 'closing', next: 'closed', requestId: request?.id, at: closedAt,
    });
    return true;
  })();
}

module.exports = {
  RETRY_MS, activeRequest, createRequest, noteNotification, resolveRequest, ticketEvent,
  beginClose, beginInactivityClose, canDeleteInactiveTicket, closeIntent, rollbackClose, completeClose,
};
