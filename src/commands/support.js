'use strict';

const { SlashCommandBuilder } = require('discord.js');
const support = require('../systems/support');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { setting, setSetting, UserError } = require('../services/permissions');
const { guard } = require('./shared');

const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('support')
    .setDescription('Help center, saved replies and support operations')
    .addSubcommand((sub) => sub.setName('faq').setDescription('Search the public help center').addStringOption((option) => option.setName('query').setDescription('What do you need help with?').setRequired(true).setMaxLength(80)))
    .addSubcommand((sub) => sub.setName('faq-add').setDescription('Publish or update a help article').addStringOption((option) => option.setName('slug').setDescription('Short unique key').setRequired(true).setMaxLength(48)).addStringOption((option) => option.setName('title').setDescription('Article heading').setRequired(true).setMaxLength(100)).addStringOption((option) => option.setName('body').setDescription('Answer and useful steps').setRequired(true).setMaxLength(3500)))
    .addSubcommand((sub) => sub.setName('faq-list').setDescription('List published help articles'))
    .addSubcommand((sub) => sub.setName('faq-remove').setDescription('Unpublish a help article').addStringOption((option) => option.setName('slug').setDescription('Article key').setRequired(true).setMaxLength(48)))
    .addSubcommand((sub) => sub.setName('macro-add').setDescription('Save or update a staff reply template').addStringOption((option) => option.setName('slug').setDescription('Short unique key').setRequired(true).setMaxLength(48)).addStringOption((option) => option.setName('title').setDescription('Template name').setRequired(true).setMaxLength(100)).addStringOption((option) => option.setName('body').setDescription('Reply text; supports {user}, {staff}, {ticket}, {server}').setRequired(true).setMaxLength(1800)))
    .addSubcommand((sub) => sub.setName('macro-list').setDescription('List saved staff reply templates'))
    .addSubcommand((sub) => sub.setName('macro-remove').setDescription('Archive a staff reply template').addStringOption((option) => option.setName('slug').setDescription('Template key').setRequired(true).setMaxLength(48)))
    .addSubcommand((sub) => sub.setName('reply').setDescription('Send a saved reply inside the current ticket').addStringOption((option) => option.setName('slug').setDescription('Template key').setRequired(true).setMaxLength(48)))
    .addSubcommand((sub) => sub.setName('metrics').setDescription('Review response times and customer satisfaction'))
    .addSubcommand((sub) => sub.setName('sla').setDescription('Set first-response targets by ticket priority').addStringOption((option) => option.setName('priority').setDescription('Ticket priority').setRequired(true).addChoices(...PRIORITIES.map((value) => ({ name: value[0].toUpperCase() + value.slice(1), value })))).addIntegerOption((option) => option.setName('minutes').setDescription('Target in minutes (5–10080)').setRequired(true).setMinValue(5).setMaxValue(10080))),

  async execute({ interaction }) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (sub === 'faq') {
      const articles = support.searchArticles(guildId, interaction.options.getString('query', true));
      return respond(interaction, {
        embeds: [embeds.info({
          section: 'EREBUS HELP CENTER', title: 'SEARCH RESULTS',
          description: articles.length
            ? articles.map((article) => `• **${article.title}**\n${article.body.slice(0, 230)}${article.body.length > 230 ? '…' : ''}`).join('\n\n')
            : 'No matching help articles were found. Open the public Support panel to start a private request.',
          footerNote: 'PUBLIC HELP ARTICLES',
        })], ephemeral: true,
      });
    }

    if (sub === 'faq-add') {
      guard(interaction, 'staff');
      const article = support.upsertArticle(guildId, {
        slug: interaction.options.getString('slug', true),
        title: interaction.options.getString('title', true),
        body: interaction.options.getString('body', true),
        actorId: interaction.user.id,
      });
      return respond(interaction, { embeds: [embeds.success(`**${article.title}** is now published in the Help Center. The Support panel will show it automatically.`, 'Help article published')], ephemeral: true });
    }

    if (sub === 'faq-list') {
      guard(interaction, 'staff');
      const rows = support.listArticles(guildId);
      return respond(interaction, { embeds: [embeds.info({ section: 'EREBUS HELP CENTER', title: 'PUBLISHED ARTICLES', description: rows.length ? rows.map((row) => `**${row.title}**  ·  (${row.slug})`).join('\n') : 'No help articles have been published.' })], ephemeral: true });
    }

    if (sub === 'faq-remove') {
      guard(interaction, 'admin');
      const removed = support.removeArticle(guildId, interaction.options.getString('slug', true));
      if (!removed) throw new UserError('No active article uses that slug.');
      return respond(interaction, { embeds: [embeds.success('The article is no longer visible in the public Help Center. Existing support tickets are unchanged.')], ephemeral: true });
    }

    if (sub === 'macro-add') {
      guard(interaction, 'staff');
      const macro = support.upsertMacro(guildId, {
        slug: interaction.options.getString('slug', true), title: interaction.options.getString('title', true),
        body: interaction.options.getString('body', true), actorId: interaction.user.id,
      });
      return respond(interaction, { embeds: [embeds.success(`Saved **${macro.title}**. Use /support reply with slug ${macro.slug} inside an open ticket.`, 'Reply template saved')], ephemeral: true });
    }

    if (sub === 'macro-list') {
      guard(interaction, 'staff');
      const rows = support.listMacros(guildId);
      return respond(interaction, { embeds: [embeds.info({ section: 'STAFF WORKSPACE', title: 'SAVED REPLIES', description: rows.length ? rows.map((row) => `**${row.title}**  ·  (${row.slug})\n${row.body.slice(0, 120)}`).join('\n\n') : 'No reply templates have been saved yet.' })], ephemeral: true });
    }

    if (sub === 'macro-remove') {
      guard(interaction, 'admin');
      const removed = support.removeMacro(guildId, interaction.options.getString('slug', true));
      if (!removed) throw new UserError('No active reply template uses that slug.');
      return respond(interaction, { embeds: [embeds.success('The reply template has been archived.')], ephemeral: true });
    }

    if (sub === 'reply') {
      guard(interaction, 'staff');
      const ticket = db().prepare(`SELECT * FROM tickets WHERE guild_id = ? AND channel_id = ? AND status = 'open'`).get(guildId, interaction.channelId);
      if (!ticket) throw new UserError('Use saved replies from inside an open ticket channel.');
      const macro = support.getMacro(guildId, interaction.options.getString('slug', true));
      if (!macro) throw new UserError('That reply template is unavailable. Check `/support macro-list`.');
      const body = support.renderMacro(macro, { userId: ticket.opener_id, staffId: interaction.user.id, ticketId: ticket.id, server: interaction.guild.name });
      await interaction.channel.send({ embeds: [embeds.info({ section: 'EREBUS SUPPORT', title: macro.title, description: body, footerNote: `SAVED REPLY · SESSION #${ticket.id}` })], allowedMentions: { parse: [] } });
      support.recordStaffResponse(ticket.id, interaction.user.id);
      return respond(interaction, { embeds: [embeds.success(`Sent **${macro.title}** to ticket #${ticket.id}.`)], ephemeral: true });
    }

    if (sub === 'metrics') {
      guard(interaction, 'staff');
      const data = support.metrics(guildId);
      const response = data.medianFirstResponseMs === null ? 'No staff response times recorded yet.' : data.medianFirstResponseMs < 60_000 ? `${Math.round(data.medianFirstResponseMs / 1000)} seconds` : `${(data.medianFirstResponseMs / 60_000).toFixed(1)} minutes`;
      const satisfaction = data.satisfaction === null ? 'No ratings yet' : `${data.satisfaction.toFixed(2)} / 5 across ${data.feedbackCount} rating(s)`;
      return respond(interaction, { embeds: [embeds.info({ section: 'EREBUS SUPPORT INTELLIGENCE', title: 'SERVICE HEALTH', fields: [
        { name: 'Open requests', value: String(data.open), inline: true },
        { name: 'Unassigned', value: String(data.unassigned), inline: true },
        { name: 'Past first-response target', value: String(data.overdue), inline: true },
        { name: 'Median first response', value: response, inline: true },
        { name: 'Closed sessions', value: String(data.closed), inline: true },
        { name: 'Customer satisfaction', value: satisfaction, inline: true },
      ], footerNote: 'SERVICE METRICS · STAFF ONLY' })], ephemeral: true });
    }

    if (sub === 'sla') {
      guard(interaction, 'admin');
      const priority = interaction.options.getString('priority', true);
      const minutes = interaction.options.getInteger('minutes', true);
      setSetting(guildId, `support.sla.${priority}`, minutes);
      return respond(interaction, { embeds: [embeds.success(`New **${priority}** tickets now have a first-response target of **${minutes} minutes**. Existing tickets keep their current target.`, 'Response target updated')], ephemeral: true });
    }

    throw new UserError('That support action is not available.');
  },
};
