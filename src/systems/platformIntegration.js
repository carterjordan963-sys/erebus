'use strict';

/**
 * Secure, review-first bridge from the EREBUS website webhook inbox to Discord.
 * This deliberately does not fulfill Synthetic orders or grant customer roles:
 * the current website only verifies and stores SellAuth events, and no
 * provider fulfillment contract or verified Discord identity mapping exists.
 */
const { defineModule } = require('../core/manifest');
const { db } = require('../db/connection');
const logger = require('../core/logger');
const mod = defineModule('platformIntegration', { description: 'Authenticated EREBUS website event inbox' });

const BASE_URL = String(process.env.EREBUS_PLATFORM_API_URL || '').trim().replace(/\/$/, '');
const SECRET = String(process.env.EREBUS_PLATFORM_SYNC_SECRET || '').trim();
const ALERT_CHANNEL = String(process.env.EREBUS_COMMERCE_ALERT_CHANNEL_ID || '').trim();
const POLL_MS = Math.max(30_000, Math.min(15 * 60_000, Number(process.env.EREBUS_PLATFORM_POLL_MS) || 60_000));
let timer = null;
let polling = false;

function safeSummary(payload) {
  const data = payload && typeof payload === 'object' ? payload : {};
  const candidate = data.data && typeof data.data === 'object' ? data.data : data;
  const pick = (...keys) => {
    for (const key of keys) {
      const value = candidate[key] ?? data[key];
      if (typeof value === 'string' || typeof value === 'number') return String(value).slice(0, 120);
    }
    return '';
  };
  // Never retain full payloads: webhook bodies may contain personal data.
  return JSON.stringify({
    orderId: pick('order_id', 'orderId', 'id'),
    status: pick('status', 'payment_status'),
    product: pick('product_name', 'product', 'name'),
    currency: pick('currency'),
    amount: pick('total', 'amount', 'price'),
    customerReference: pick('customer_id', 'user_id', 'email') ? '[present]' : '',
  });
}

function recordEvent(event) {
  const eventId = String(event?.id || '').trim().slice(0, 200);
  const eventType = String(event?.type || 'unknown').trim().slice(0, 120);
  if (!eventId) return false;
  const result = db().prepare(`
    INSERT OR IGNORE INTO platform_event_inbox (event_id, event_type, received_at, payload_summary)
    VALUES (?, ?, ?, ?)
  `).run(eventId, eventType, String(event.receivedAt || new Date().toISOString()).slice(0, 40), safeSummary(event.payload));
  return result.changes === 1;
}

async function notifyPending(client) {
  if (!ALERT_CHANNEL) return;
  const channel = await client.channels.fetch(ALERT_CHANNEL).catch(() => null);
  if (!channel?.isTextBased?.() || !channel.send) {
    logger.warn('Platform integration: configured alert channel is unavailable or not text-based');
    return;
  }
  const rows = db().prepare(`SELECT * FROM platform_event_inbox WHERE status = 'received' ORDER BY received_at LIMIT 10`).all();
  for (const row of rows) {
    try {
      await channel.send({
        embeds: [{
          color: 0xFFFFFF,
          title: 'EREBUS / WEBSITE EVENT',
          description: `A verified SellAuth webhook was received and stored. **Staff review is required.**\n\n**Event:** \`${row.event_type}\`\n**Reference:** \`${row.event_id}\`\n**Received:** ${row.received_at}\n\n\`\`\`json\n${row.payload_summary}\n\`\`\``,
          footer: { text: 'No payment, entitlement, role, or product fulfillment was automatically applied.' },
        }],
        allowedMentions: { parse: [] },
      });
      db().prepare("UPDATE platform_event_inbox SET status = 'notified', notified_at = ?, last_error = NULL WHERE event_id = ? AND status = 'received'")
        .run(Date.now(), row.event_id);
    } catch (error) {
      db().prepare("UPDATE platform_event_inbox SET last_error = ? WHERE event_id = ?")
        .run(String(error?.message || error).slice(0, 500), row.event_id);
      logger.error(`Platform event ${row.event_id} could not be posted to Discord`, error);
      break;
    }
  }
}

async function poll(client) {
  if (polling || !BASE_URL || !SECRET) return;
  polling = true;
  try {
    const readState = (key) => db().prepare('SELECT state_value FROM platform_integration_state WHERE state_key = ?').get(key)?.state_value || '';
    const writeState = (key, value) => db().prepare(`
      INSERT INTO platform_integration_state (state_key, state_value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(state_key) DO UPDATE SET state_value = excluded.state_value, updated_at = excluded.updated_at
    `).run(key, String(value), Date.now());
    let after = readState('last_received_at');
    let afterId = readState('last_event_id');
    // Drain a bounded number of pages each poll; remaining events continue on the next tick.
    for (let page = 0; page < 10; page += 1) {
      const url = new URL(`${BASE_URL}/api/integrations/discord/events`);
      url.searchParams.set('limit', '50');
      if (after) url.searchParams.set('after', after);
      if (afterId) url.searchParams.set('afterId', afterId);
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${SECRET}`, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Platform API returned HTTP ${response.status}`);
      const body = await response.json();
      if (!Array.isArray(body.events)) throw new Error('Platform API response did not contain an events array');
      if (!body.events.length) break;
      for (const event of body.events) {
        recordEvent(event);
        after = String(event.receivedAt || '');
        afterId = String(event.id || '');
        if (after && afterId) {
          writeState('last_received_at', after);
          writeState('last_event_id', afterId);
        }
      }
      if (body.events.length < 50) break;
    }
    await notifyPending(client);
  } catch (error) {
    logger.warn(`Platform integration poll failed: ${String(error?.message || error).slice(0, 300)}`);
  } finally {
    polling = false;
  }
}

mod.onReady(async (client) => {
  if (!BASE_URL || !SECRET) {
    logger.info('Platform integration is disabled; set EREBUS_PLATFORM_API_URL and EREBUS_PLATFORM_SYNC_SECRET to enable it');
    return;
  }
  if (timer) clearInterval(timer);
  await poll(client);
  timer = setInterval(() => { poll(client).catch((error) => logger.error('Platform integration worker failed', error)); }, POLL_MS);
  timer.unref?.();
  logger.info(`Platform integration worker enabled (poll interval ${POLL_MS}ms)`);
}, { label: 'platformIntegration:poll', order: 80 });

module.exports = { manifest: mod.manifest, recordEvent, safeSummary, poll };
