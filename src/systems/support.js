'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('support');

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const interactions = require('../core/interactions');
const scheduler = require('../services/scheduler');
const logger = require('../core/logger');
const { setting, staffRoles, levelOf, LEVELS, UserError } = require('../services/permissions');

const PRIORITIES = Object.freeze({ low: 24 * 60, normal: 4 * 60, high: 60, urgent: 15 });

function cleanSlug(value) {
  const slug = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);
  if (!slug) throw new UserError('Use a short slug made from letters, numbers and hyphens.');
  return slug;
}

function upsertArticle(guildId, { slug, title, body, tags = [], actorId }) {
  const key = cleanSlug(slug);
  const cleanTitle = String(title || '').trim().slice(0, 100);
  const cleanBody = String(body || '').trim().slice(0, 3500);
  if (!cleanTitle || cleanBody.length < 12) throw new UserError('Add a title and at least a little useful help text.');
  const now = Date.now();
  const tagsJson = JSON.stringify([...new Set(tags.map((tag) => String(tag).toLowerCase().trim()).filter(Boolean))].slice(0, 12));
  db().prepare(`INSERT INTO support_articles (guild_id, slug, title, body, tags, active, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT (guild_id, slug) DO UPDATE SET title=excluded.title, body=excluded.body, tags=excluded.tags, active=1, updated_at=excluded.updated_at`)
    .run(String(guildId), key, cleanTitle, cleanBody, tagsJson, actorId || null, now, now);
  return getArticle(guildId, key);
}

function getArticle(guildId, slug) {
  return db().prepare('SELECT * FROM support_articles WHERE guild_id = ? AND slug = ? AND active = 1').get(String(guildId), cleanSlug(slug)) || null;
}

function listArticles(guildId, limit = 25) {
  return db().prepare('SELECT * FROM support_articles WHERE guild_id = ? AND active = 1 ORDER BY title COLLATE NOCASE LIMIT ?')
    .all(String(guildId), Math.max(1, Math.min(25, Number(limit) || 25)));
}

function searchArticles(guildId, query, limit = 6) {
  const term = `%${String(query || '').trim().slice(0, 80)}%`;
  if (term === '%%') return listArticles(guildId, limit);
  return db().prepare(`SELECT * FROM support_articles WHERE guild_id = ? AND active = 1
    AND (title LIKE ? OR body LIKE ? OR tags LIKE ?) ORDER BY title COLLATE NOCASE LIMIT ?`)
    .all(String(guildId), term, term, term, Math.max(1, Math.min(10, Number(limit) || 6)));
}

function removeArticle(guildId, slug) {
  return db().prepare('UPDATE support_articles SET active = 0, updated_at = ? WHERE guild_id = ? AND slug = ? AND active = 1')
    .run(Date.now(), String(guildId), cleanSlug(slug)).changes === 1;
}

function upsertMacro(guildId, { slug, title, body, actorId }) {
  const key = cleanSlug(slug);
  const cleanTitle = String(title || '').trim().slice(0, 100);
  const cleanBody = String(body || '').trim().slice(0, 1800);
  if (!cleanTitle || !cleanBody) throw new UserError('A macro needs a title and message body.');
  const now = Date.now();
  db().prepare(`INSERT INTO support_macros (guild_id, slug, title, body, active, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT (guild_id, slug) DO UPDATE SET title=excluded.title, body=excluded.body, active=1, updated_at=excluded.updated_at`)
    .run(String(guildId), key, cleanTitle, cleanBody, actorId || null, now, now);
  return getMacro(guildId, key);
}

function getMacro(guildId, slug) {
  return db().prepare('SELECT * FROM support_macros WHERE guild_id = ? AND slug = ? AND active = 1').get(String(guildId), cleanSlug(slug)) || null;
}

function listMacros(guildId) {
  return db().prepare('SELECT * FROM support_macros WHERE guild_id = ? AND active = 1 ORDER BY title COLLATE NOCASE').all(String(guildId));
}

function removeMacro(guildId, slug) {
  return db().prepare('UPDATE support_macros SET active = 0, updated_at = ? WHERE guild_id = ? AND slug = ? AND active = 1')
    .run(Date.now(), String(guildId), cleanSlug(slug)).changes === 1;
}

function renderMacro(macro, { userId, staffId, ticketId, server }) {
  return String(macro.body)
    .replaceAll('{user}', `<@${userId}>`)
    .replaceAll('{staff}', `<@${staffId}>`)
    .replaceAll('{ticket}', String(ticketId))
    .replaceAll('{server}', String(server || 'the server'));
}

function slaMinutes(guildId, priority = 'normal') {
  const fallback = PRIORITIES[priority] || PRIORITIES.normal;
  const configured = Number(setting(guildId, `support.sla.${priority}`, fallback));
  return Number.isFinite(configured) ? Math.max(5, Math.min(10080, Math.round(configured))) : fallback;
}

function slaDueAt(guildId, priority = 'normal', now = Date.now()) {
  return now + slaMinutes(guildId, priority) * 60_000;
}

function scheduleSla(ticket) {
  if (!ticket || ticket.status !== 'open' || ticket.first_response_at) return null;
  const dueAt = Number(ticket.sla_due_at || slaDueAt(ticket.guild_id, ticket.priority, ticket.created_at));
  scheduler.cancel('support.ticket-sla', { ticketId: Number(ticket.id) });
  return scheduler.schedule('support.ticket-sla', dueAt, { ticketId: Number(ticket.id), guildId: String(ticket.guild_id) }, { guildId: String(ticket.guild_id) });
}

function ticketMessageActor(message, ticket) {
  if (!message?.guild || !message.author?.id || message.author.bot || message.webhookId || message.system
    || String(message.guild.id) !== String(ticket.guild_id) || String(message.channelId) !== String(ticket.channel_id)) return null;
  const id = String(message.author.id);
  const member = message.member || message.guild.members.cache?.get(id);
  const staff = Boolean(member && levelOf(member, message.guild) >= LEVELS.staff);
  if (staff || id === String(ticket.opener_id)) return { id, staff };
  const invited = db().prepare('SELECT 1 FROM ticket_participants WHERE ticket_id = ? AND user_id = ?').get(ticket.id, id);
  return invited ? { id, staff: false } : null;
}

async function trackTicketMessage(message) {
  if (!message?.guild || !message.channelId || !message.author?.id || message.author.bot || message.webhookId || message.system) return;
  const database = db();
  const ticket = database.prepare(`
    SELECT * FROM tickets WHERE guild_id = ? AND channel_id = ? AND status IN ('open', 'closing') LIMIT 1
  `).get(message.guild.id, message.channelId);
  if (!ticket) return;
  const actor = ticketMessageActor(message, ticket);
  if (!actor) return;
  const now = Number(message.createdTimestamp || Date.now());
  if (now < Number(ticket.last_activity_at ?? ticket.created_at)) return;
  const lifecycle = require('./ticketLifecycle');

  const withdrawn = database.transaction(() => {
    const changed = database.prepare(`
      UPDATE tickets SET last_activity_at = ?, inactivity_warned_at = NULL,
        inactivity_warning_message_id = NULL, inactivity_retry_at = NULL,
        first_response_at = COALESCE(first_response_at, ?)
      WHERE id = ? AND status IN ('open', 'closing')
        AND (COALESCE(last_activity_at, created_at) < ? OR
          (COALESCE(last_activity_at, created_at) = ? AND (inactivity_warned_at IS NOT NULL OR first_response_at IS NULL)))
    `).run(now, actor.staff ? now : null, ticket.id, now, now).changes;
    if (!changed) return null;
    if (ticket.inactivity_warned_at) {
      lifecycle.ticketEvent(database, ticket, 'ticket.inactivity.reset', {
        actorId: actor.id, prior: 'warned', next: 'active', at: now,
      });
    }
    const request = lifecycle.activeRequest(database, ticket.id);
    if (request?.direction === 'staff' && request.requester_id === actor.id && now >= request.created_at) {
      const reason = 'The requesting staff member replied in the ticket.';
      if (lifecycle.resolveRequest(database, ticket, request.id, { state: 'cancelled', actorId: actor.id, reason, now })) {
        return { request, reason };
      }
    }
    return null;
  })();
  if (ticket.inactivity_warning_message_id) {
    try {
      const oldWarning = await message.channel?.messages?.fetch(String(ticket.inactivity_warning_message_id));
      if (oldWarning?.author?.id === message.client?.user?.id || oldWarning?.author?.bot) {
        await oldWarning.edit({
          embeds: [embeds.success('A new message was received, so this ticket will stay open. The inactivity timer has restarted.', 'Ticket kept open')],
          components: [],
          allowedMentions: { parse: [], repliedUser: false },
        });
      }
    } catch (error) {
      logger.info(`Inactivity reminder for ticket #${ticket.id} could not be updated: ${error.message}`);
    }
  }
  if (actor.staff && !ticket.first_response_at) scheduler.cancel('support.ticket-sla', { ticketId: Number(ticket.id) });
  if (withdrawn) {
    const { refreshCloseRequest } = require('./tickets');
    await refreshCloseRequest(message.channel, ticket, withdrawn.request, 'cancelled', withdrawn.reason);
  }
}

function recordStaffResponse(ticketId, staffId, now = Date.now()) {
  const ticket = db().prepare(`SELECT * FROM tickets WHERE id = ? AND status = 'open'`).get(Number(ticketId));
  if (!ticket) return { ok: false, reason: 'ticket-not-open' };
  const result = db().prepare(`UPDATE tickets SET first_response_at = COALESCE(first_response_at, ?),
    last_activity_at = MAX(COALESCE(last_activity_at, created_at), ?), inactivity_warned_at = NULL, inactivity_warning_message_id = NULL, inactivity_retry_at = NULL
    WHERE id = ? AND status = 'open'`).run(Number(now), Number(now), ticket.id);
  if (!ticket.first_response_at) scheduler.cancel('support.ticket-sla', { ticketId: Number(ticket.id) });
  return { ok: result.changes > 0, ticket };
}

function metrics(guildId) {
  const open = db().prepare(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status IN ('open','closing')`).get(guildId).n;
  const unassigned = db().prepare(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status = 'open' AND (claimed_by IS NULL OR claimed_by = '')`).get(guildId).n;
  const overdue = db().prepare(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status = 'open' AND first_response_at IS NULL AND sla_due_at IS NOT NULL AND sla_due_at < ?`).get(guildId, Date.now()).n;
  const responseRows = db().prepare(`SELECT first_response_at - created_at AS ms FROM tickets WHERE guild_id = ? AND first_response_at IS NOT NULL ORDER BY first_response_at - created_at`).all(guildId);
  const median = responseRows.length ? responseRows[Math.floor((responseRows.length - 1) / 2)].ms : null;
  const feedback = db().prepare('SELECT COUNT(*) AS count, AVG(rating) AS average FROM ticket_feedback WHERE guild_id = ?').get(guildId);
  const closed = db().prepare(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status = 'closed'`).get(guildId).n;
  return { open, unassigned, overdue, medianFirstResponseMs: median, feedbackCount: feedback.count, satisfaction: feedback.average === null ? null : Number(feedback.average), closed };
}

async function sendTicketFeedbackPrompt(client, ticket) {
  if (!ticket?.opener_id || !ticket?.id) return { ok: false, reason: 'invalid-ticket' };
  const user = await client.users.fetch(String(ticket.opener_id)).catch(() => null);
  if (!user) return { ok: false, reason: 'user-unavailable' };
  const existing = db().prepare('SELECT rating FROM ticket_feedback WHERE ticket_id = ?').get(ticket.id);
  if (existing) return { ok: false, reason: 'already-rated' };
  const row = new ActionRowBuilder().addComponents(
    ...[1, 2, 3, 4, 5].map((rating) => new ButtonBuilder()
      .setCustomId(interactions.cid('support', 'feedback', ticket.id, rating))
      .setLabel(`${rating} ${rating === 1 ? 'star' : 'stars'}`)
      .setStyle(rating >= 4 ? ButtonStyle.Success : ButtonStyle.Secondary)),
  );
  try {
    const message = await user.send({
      embeds: [embeds.info({
        section: 'EREBUS SUPPORT',
        title: 'How did we do?',
        description: `Your support session **#${ticket.id}** has been closed. Rate the help you received. Your feedback helps the team improve.`,
        footerNote: 'ONE RESPONSE PER TICKET',
      })],
      components: [row],
      allowedMentions: { parse: [] },
    });
    return { ok: true, message };
  } catch (error) {
    logger.info(`Could not DM ticket feedback request for ticket #${ticket.id}: ${error.message}`);
    return { ok: false, reason: 'dm-disabled' };
  }
}

async function showFaqIndex(interaction) {
  const articles = listArticles(interaction.guildId, 25);
  if (!articles.length) {
    return interaction.reply({ embeds: [embeds.info({ section: 'EREBUS HELP CENTER', title: 'Help articles are being prepared', description: 'The team has not published any help articles yet. Use the Support panel to open a private request.' })], ephemeral: true });
  }
  const options = articles.map((article) => ({ label: article.title.slice(0, 100), value: article.slug, description: article.body.replace(/\s+/g, ' ').slice(0, 95) || 'Open this help article' }));
  const menu = new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
    .setCustomId(interactions.cid('support', 'article'))
    .setPlaceholder('Choose a help article')
    .addOptions(options));
  return interaction.reply({
    embeds: [embeds.info({ section: 'EREBUS HELP CENTER', title: 'Find a quick answer', description: `Browse **${articles.length}** published article${articles.length === 1 ? '' : 's'}. Choose a topic below. If the answer isn't here, open a private support ticket.` })],
    components: [menu], ephemeral: true,
  });
}

mod.button('support', 'faq', async ({ interaction }) => showFaqIndex(interaction));
mod.select('support', 'article', async ({ interaction }) => {
  const article = getArticle(interaction.guildId, interaction.values?.[0]);
  if (!article) throw new UserError('That help article is no longer available. Open the Help Center again.');
  await interaction.reply({ embeds: [embeds.info({ section: 'EREBUS HELP CENTER', title: article.title, description: article.body, footerNote: `ARTICLE · ${article.slug}` })], ephemeral: true, allowedMentions: { parse: [] } });
});

mod.button('support', 'feedback', async ({ interaction, args }) => {
  const ticketId = Number(args[0]);
  const rating = Number(args[1]);
  const ticket = db().prepare('SELECT id, guild_id, opener_id, status FROM tickets WHERE id = ?').get(ticketId);
  if (!ticket || ticket.status !== 'closed' || ticket.opener_id !== interaction.user.id || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return interaction.reply({ embeds: [embeds.error('This rating request is invalid, expired or belongs to another member.')], ephemeral: true });
  }
  db().prepare('INSERT OR IGNORE INTO ticket_feedback (ticket_id, guild_id, user_id, rating, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(ticket.id, ticket.guild_id, interaction.user.id, rating, Date.now());
  return interaction.update({
    embeds: [embeds.success(`Thank you for rating your support experience **${rating}/5**. Your feedback has been recorded.`, 'Feedback received')],
    components: [],
  });
});

mod.job('support.ticket-sla', async ({ ticketId, guildId }, { client }) => {
  const ticket = db().prepare(`SELECT * FROM tickets WHERE id = ? AND guild_id = ? AND status = 'open'`).get(Number(ticketId), String(guildId));
  if (!ticket || ticket.first_response_at || ticket.sla_alerted_at) return;
  const channel = await client.channels.fetch(String(ticket.channel_id)).catch(() => null);
  if (!channel?.isTextBased?.()) return;
  const dueAt = Number(ticket.sla_due_at || 0);
  if (dueAt > Date.now()) {
    scheduler.schedule('support.ticket-sla', dueAt, { ticketId: Number(ticket.id), guildId: String(guildId) }, { guildId: String(guildId) });
    return;
  }
  const elapsed = Math.max(0, Math.floor((Date.now() - dueAt) / 60_000));
  await channel.send({
    embeds: [embeds.warning(`This request has not received its first staff response within the configured ${slaMinutes(guildId, ticket.priority)}-minute target. It is now ${elapsed} minute(s) past target. Please claim and respond when available.`, 'Support response target missed')],
    allowedMentions: { parse: [] },
  });
  db().prepare('UPDATE tickets SET sla_alerted_at = ? WHERE id = ? AND first_response_at IS NULL').run(Date.now(), ticket.id);
});

module.exports = {
  PRIORITIES, cleanSlug, upsertArticle, getArticle, listArticles, searchArticles, removeArticle,
  upsertMacro, getMacro, listMacros, removeMacro, renderMacro, slaMinutes, slaDueAt,
  scheduleSla, trackTicketMessage, ticketMessageActor, recordStaffResponse, metrics, sendTicketFeedbackPrompt,
};

mod.on(require('discord.js').Events.MessageCreate, (message) => {
  if (!message.guild || message.author?.bot) return undefined;
  return trackTicketMessage(message);
}, { priority: 110, label: 'support:ticket-activity' });

module.exports.manifest = mod.manifest;
