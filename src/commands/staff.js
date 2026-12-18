'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('staffCommand');

const fs = require('node:fs');
const path = require('node:path');
const { ChannelType, SlashCommandBuilder, AttachmentBuilder, escapeMarkdown } = require('discord.js');
const { db } = require('../db/connection');
const { guard } = require('./shared');
const { requireLevel, canReadTicketArchive, setting, UserError } = require('../services/permissions');
const { capitalize } = require('../ui/text');
const panels = require('../services/panels');
const tickets = require('../systems/tickets');
const audit = require('../services/audit');
const embeds = require('../services/embeds');
const ui = require('../services/components');
const { respond } = require('../core/interactions');
const config = require('../config');

const STAFF_BANNER_PATH = path.join(config.root, 'assets', 'banners', 'member.jpg');
const STAFF_BANNER_NAME = 'erebus-staff-operations.jpg';

function staffCard(guildId, title, description, sections = []) {
  // Banners are opt-in (`design.banners`), as on panels.
  const files = setting(guildId, 'design.banners', false) === true && fs.existsSync(STAFF_BANNER_PATH)
    ? [new AttachmentBuilder(STAFF_BANNER_PATH, { name: STAFF_BANNER_NAME })]
    : [];
  return ui.message([ui.card({
    eyebrow: 'Staff operations',
    title,
    description,
    sections,
    bannerUrl: files.length ? `attachment://${STAFF_BANNER_NAME}` : '',
    footer: 'Private staff network',
    accent: ui.COLORS.silver,
  })], { files, ephemeral: true, allowedMentions: { parse: [] } });
}

function dashboardMessage(guildId) {
  const database = db();
  const open = database.prepare(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status IN ('open','closing')`).get(guildId).n;
  const closed = database.prepare(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status = 'closed'`).get(guildId).n;
  const savedTranscripts = database.prepare(`SELECT COUNT(*) AS n FROM ticket_transcripts t JOIN tickets k ON k.id = t.ticket_id WHERE k.guild_id = ?`).get(guildId).n;
  const pendingVouches = database.prepare(`SELECT COUNT(*) AS n FROM vouches WHERE guild_id = ? AND status = 'pending'`).get(guildId).n;
  const pendingApps = database.prepare(`SELECT COUNT(*) AS n FROM applications WHERE guild_id = ? AND status = 'pending'`).get(guildId).n;
  const pendingSuggestions = database.prepare(`SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ? AND status = 'pending'`).get(guildId).n;
  return staffCard(guildId, 'Staff dashboard', 'Private operations overview. Every staff action is re-authorized when used.', [
    { title: 'LIVE TICKET QUEUE', body: `**${open}** open · **${closed}** closed` },
    { title: 'SAVED RECORDS', body: `**${savedTranscripts}** ticket transcripts` },
    { title: 'PENDING REVIEWS', body: `Vouches: **${pendingVouches}** · Applications: **${pendingApps}** · Suggestions: **${pendingSuggestions}**` },
    { title: 'INTERNAL DATA', body: 'This dashboard is private. Do not share screenshots, ticket records or staff notes outside the team.' },
  ]);
}


function pendingMessage(guildId, preview = false) {
  const limit = preview ? 5 : 8;
  const vouches = db().prepare(`SELECT id, author_id, target_id, rating, experience FROM vouches WHERE guild_id = ? AND status = 'pending' ORDER BY id DESC LIMIT ?`).all(guildId, limit);
  const apps = db().prepare(`SELECT id, kind, user_id FROM applications WHERE guild_id = ? AND status = 'pending' ORDER BY id DESC LIMIT ?`).all(guildId, limit);
  const suggestions = db().prepare(`SELECT id, title, author_id FROM suggestions WHERE guild_id = ? AND status = 'pending' ORDER BY id DESC LIMIT ?`).all(guildId, limit);
  return staffCard(guildId, 'Pending review queues', 'Internal work awaiting a staff decision. Open the relevant review item before responding.', [
    { title: `PENDING VOUCHES · ${vouches.length}`, body: vouches.length ? vouches.map((row) => `#${row.id} · ${row.rating ? `${row.rating}/5` : 'unrated'} · <@${row.author_id}> → <@${row.target_id}> · ${String(row.experience).slice(0, 60)}`).join('\n') : 'None' },
    { title: `PENDING APPLICATIONS · ${apps.length}`, body: apps.length ? apps.map((row) => `#${row.id} · ${row.kind} · <@${row.user_id}>`).join('\n') : 'None' },
    { title: `PENDING SUGGESTIONS · ${suggestions.length}`, body: suggestions.length ? suggestions.map((row) => `#${row.id} · ${String(row.title).slice(0, 80)} · <@${row.author_id}>`).join('\n') : 'None' },
  ]);
}

const data = new SlashCommandBuilder()
  .setName('staff')
  .setDescription('Private EREBUS staff tools and operational dashboards')
  .addSubcommand((sub) => sub.setName('dashboard').setDescription('Show live staff queue counts'))
  .addSubcommand((sub) => sub.setName('member').setDescription('View a private member profile and moderation summary').addUserOption((option) => option.setName('member').setDescription('Member to inspect').setRequired(true)))
  .addSubcommand((sub) => sub.setName('publish').setDescription('Publish the staff panel in an existing private channel').addChannelOption((option) => option.setName('channel').setDescription('Private staff channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
  .addSubcommand((sub) => sub.setName('tickets').setDescription('List the latest open support tickets'))
  .addSubcommand((sub) => sub.setName('transcripts').setDescription('Browse the saved ticket transcript archive').addIntegerOption((option) => option.setName('page').setDescription('Page number').setMinValue(1).setMaxValue(10000)))
  .addSubcommand((sub) => sub.setName('pending').setDescription('Review pending vouches, applications and suggestions'))
  .addSubcommand((sub) => sub.setName('note').setDescription('Add a private staff note to a member').addUserOption((option) => option.setName('member').setDescription('Member to annotate').setRequired(true)).addStringOption((option) => option.setName('text').setDescription('Internal note; visible to staff only').setRequired(true).setMaxLength(900)))
  .addSubcommand((sub) => sub.setName('notes').setDescription('Read private staff notes for a member').addUserOption((option) => option.setName('member').setDescription('Member whose notes to view').setRequired(true)))
  .addSubcommand((sub) => sub.setName('logs').setDescription('Show recent EREBUS staff and system audit events'));

module.exports = {
  data,
  async execute({ interaction, client }) {
    const sub = interaction.options.getSubcommand();
    guard(interaction, sub === 'transcripts' ? 'user' : 'staff');
    const guildId = interaction.guildId;

    if (sub === 'dashboard') {
      const preview = panels.preview('staff', guildId);
      if (preview) return respond(interaction, ui.message(preview.components, { files: preview.files, ephemeral: true }));
      return respond(interaction, dashboardMessage(guildId));
    }

    if (sub === 'publish') {
      requireLevel(interaction.member, 'staff', 'Only staff can publish the staff panel.', interaction.guild);
      const channel = interaction.options.getChannel('channel', true);
      if (channel.guildId !== guildId || !channel.isTextBased?.()) throw new UserError('Choose a text channel in this server.');
      if (!panels.isPrivateStaffChannel(interaction.guild, channel)) throw new UserError('This panel contains private server data. Deny View Channel to @everyone and allow it to at least one configured staff or administrator role first.');
      panels.bind(guildId, 'staff', channel.id);
      const state = await panels.syncOne(client, guildId, 'staff', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id });
      if (state === panels.STATUS.PRIVACY_VALIDATION_FAILED) throw new UserError('EREBUS refused to publish the staff panel there. Deny View Channel to @everyone and grant it to at least one configured staff or administrator role first.');
      return respond(interaction, { embeds: [embeds.success(`Staff panel in <#${channel.id}>: **${panels.explain(state)}**.`, 'Staff panel')], ephemeral: true });
    }

    if (sub === 'member') {
      const user = interaction.options.getUser('member', true);
      const member = await interaction.guild.members.fetch(user.id).catch(() => null);
      if (!member) throw new UserError('That member is no longer in this server.');
      const caseRows = db().prepare(`SELECT kind, COUNT(*) AS n FROM cases WHERE guild_id = ? AND user_id = ? GROUP BY kind`).all(guildId, user.id);
      const caseSummary = caseRows.length ? caseRows.map((row) => `${row.kind}: ${row.n}`).join(' · ') : 'No moderation cases';
      const notes = db().prepare('SELECT COUNT(*) AS n FROM staff_notes WHERE guild_id = ? AND user_id = ?').get(guildId, user.id).n;
      const vouches = db().prepare(`SELECT COUNT(*) AS n, AVG(rating) AS average FROM vouches WHERE guild_id = ? AND target_id = ? AND status = 'approved'`).get(guildId, user.id);
      const roles = member.roles.cache.filter((role) => role.id !== guildId).sort((a, b) => b.position - a.position).map((role) => `<@&${role.id}>`);
      const joined = member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:D>` : 'Unknown';
      const created = Math.floor(user.createdTimestamp / 1000);
      return respond(interaction, { embeds: [embeds.info({ section: 'PRIVATE STAFF LOOKUP', title: `Member file · ${escapeMarkdown(user.username)}`, description: `**User:** <@${user.id}>\n**Joined:** ${joined}\n**Account created:** <t:${created}:D>\n**Moderation history:** ${caseSummary}\n**Private staff notes:** ${notes}\n**Approved vouches:** ${vouches.n}${vouches.average ? ` · ${Number(vouches.average).toFixed(2)}/5 average` : ''}\n\n**Roles**\n${roles.length ? roles.slice(0, 18).join(' · ') : 'No additional roles'}`, footerNote: 'STAFF ONLY · USE MEMBER DATA FOR SERVER OPERATIONS' })], ephemeral: true, allowedMentions: { parse: [] } });
    }

    if (sub === 'tickets') {
      const rows = db().prepare(`SELECT id, opener_id, category, subject, status, priority, claimed_by, created_at FROM tickets WHERE guild_id = ? AND status IN ('open','closing') ORDER BY CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END, id ASC LIMIT 15`).all(guildId);
      const description = rows.length ? rows.map((row) => `**#${row.id} · ${tickets.LABELS[row.category] || row.category} · ${capitalize(row.priority || 'normal')}**\nOpened by <@${row.opener_id}> · ${row.claimed_by ? `claimed by <@${row.claimed_by}>` : 'unassigned'}\n-# ${String(row.subject || 'No subject').slice(0, 100)} · <t:${Math.floor(row.created_at / 1000)}:R>`).join('\n\n') : 'There are no open tickets in the queue.';
      return respond(interaction, { embeds: [embeds.info({ section: 'STAFF QUEUE', title: 'OPEN SUPPORT TICKETS', description, footerNote: 'Use /ticket transcripts to inspect the full archive.' })], ephemeral: true });
    }

    if (sub === 'transcripts') {
      if (!canReadTicketArchive(interaction.member, interaction.guild)) throw new UserError('Ask the server owner for transcript archive access.');
      const requestedPage = interaction.options.getInteger('page') || 1;
      const pageSize = 15;
      const total = db().prepare(`SELECT COUNT(*) AS n FROM ticket_transcripts t JOIN tickets k ON k.id = t.ticket_id WHERE k.guild_id = ?`).get(guildId).n;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(requestedPage, pages);
      const rows = db().prepare(`SELECT k.id, k.opener_id, k.category, t.messages, t.created_at AS transcript_created_at FROM ticket_transcripts t JOIN tickets k ON k.id = t.ticket_id WHERE k.guild_id = ? ORDER BY t.created_at DESC LIMIT ? OFFSET ?`).all(guildId, pageSize, (page - 1) * pageSize);
      const description = rows.length ? rows.map((row) => `**#${row.id} · ${tickets.LABELS[row.category] || row.category}**\n${row.messages} messages · <@${row.opener_id}> · <t:${Math.floor(row.transcript_created_at / 1000)}:R>`).join('\n\n') : 'No saved transcripts on this page.';
      return respond(interaction, { embeds: [embeds.info({ section: 'STAFF ARCHIVE', title: 'SAVED TICKET TRANSCRIPTS', description: `Page ${page} of ${pages} · ${total} saved transcript${total === 1 ? '' : 's'}\n\n${description}`, footerNote: 'Download a record with /ticket transcript id:<number>.' })], ephemeral: true });
    }

    if (sub === 'pending') {
      return respond(interaction, pendingMessage(guildId));
    }

    if (sub === 'note') {
      const member = interaction.options.getUser('member', true);
      const text = interaction.options.getString('text', true).trim();
      if (!text) throw new UserError('The staff note cannot be empty.');
      db().prepare('INSERT INTO staff_notes (guild_id, user_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(guildId, member.id, interaction.user.id, text, Date.now());
      return respond(interaction, { embeds: [embeds.success(`A private note was saved for <@${member.id}>. Only staff commands can retrieve it.`, 'Staff note saved')], ephemeral: true });
    }

    if (sub === 'notes') {
      const member = interaction.options.getUser('member', true);
      const rows = db().prepare('SELECT author_id, body, created_at FROM staff_notes WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 8').all(guildId, member.id);
      const description = rows.length ? rows.map((row) => `**<t:${Math.floor(row.created_at / 1000)}:f> · <@${row.author_id}>**\n${String(row.body).slice(0, 420)}`).join('\n\n') : 'No private staff notes are recorded for that member.';
      return respond(interaction, { embeds: [embeds.info({ section: 'CONFIDENTIAL STAFF NOTES', title: `Member record · ${escapeMarkdown(member.username)}`, description, footerNote: 'STAFF ONLY · HANDLE SENSITIVE NOTES RESPONSIBLY' })], ephemeral: true, allowedMentions: { parse: [] } });
    }

    if (sub === 'logs') {
      const rows = audit.recent(guildId, 12);
      const description = rows.length ? rows.map((row) => {
        let detail = {};
        try { detail = JSON.parse(row.detail || '{}'); } catch { detail = {}; }
        const suffix = detail.ticketId ? ` · ticket #${detail.ticketId}` : detail.vouchId ? ` · vouch #${detail.vouchId}` : '';
        return `\`${String(row.kind)}\` · <t:${Math.floor(row.created_at / 1000)}:R>\nActor: ${row.actor_id ? `<@${row.actor_id}>` : 'System'}${row.target_id ? ` · Target: <@${row.target_id}>` : ''}${suffix}`;
      }).join('\n\n') : 'No EREBUS audit events have been recorded yet.';
      return respond(interaction, { embeds: [embeds.info({ section: 'STAFF AUDIT', title: 'RECENT ACTIVITY', description, footerNote: 'This is EREBUS internal activity, not the Discord server Audit Log.' })], ephemeral: true, allowedMentions: { parse: [] } });
    }

    throw new UserError('That staff action is not available.');
  },
};

mod.button('staff', 'dashboard', async ({ interaction }) => {
  requireLevel(interaction.member, 'staff', 'Only configured staff can open this dashboard.', interaction.guild);
  await interaction.reply(dashboardMessage(interaction.guildId));
});

mod.button('staff', 'pending', async ({ interaction }) => {
  requireLevel(interaction.member, 'staff', 'Only configured staff can open staff review queues.', interaction.guild);
  await interaction.reply(pendingMessage(interaction.guildId, true));
});

module.exports.manifest = mod.manifest;
