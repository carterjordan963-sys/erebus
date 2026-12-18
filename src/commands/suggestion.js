'use strict';

const { SlashCommandBuilder } = require('discord.js');
const suggestions = require('../systems/suggestions');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('suggestion')
    .setDescription('Review community suggestions')
    .addSubcommand((sub) =>
      sub
        .setName('status')
        .setDescription('Change a suggestion status')
        .addIntegerOption((option) => option.setName('id').setDescription('Suggestion id').setRequired(true))
        .addStringOption((option) =>
          option
            .setName('status')
            .setDescription('New status')
            .setRequired(true)
            .addChoices(
              { name: 'Under review', value: 'review' },
              { name: 'Approved', value: 'approved' },
              { name: 'Denied', value: 'denied' },
              { name: 'Implemented', value: 'implemented' },
              { name: 'Pending', value: 'pending' },
            ),
        ),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Recent suggestions'))
    .addSubcommand((sub) => sub.setName('respond').setDescription('Post a staff response to a suggestion').addIntegerOption((option) => option.setName('id').setDescription('Suggestion id').setRequired(true)).addStringOption((option) => option.setName('message').setDescription('What the team wants the author to know').setRequired(true).setMaxLength(1000))),
  async execute({ interaction, client }) {
    guard(interaction, 'staff');

    if (interaction.options.getSubcommand() === 'respond') {
      const result = await suggestions.setStatus(client, interaction.guild.id, interaction.options.getInteger('id', true), undefined, interaction.options.getString('message', true));
      if (!result.ok) return respond(interaction, { embeds: [embeds.error('No suggestion with that id.')] });
      return respond(interaction, { embeds: [embeds.success(`A staff response was added to suggestion **#${result.row.id}** and the author was notified when DMs are available.`)] });
    }

    if (interaction.options.getSubcommand() === 'list') {
      const rows = db()
        .prepare('SELECT * FROM suggestions WHERE guild_id = ? ORDER BY id DESC LIMIT 10')
        .all(interaction.guild.id);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'SUGGESTIONS',
            title: 'RECENT',
            description: rows.length
              ? rows.map((row) => `**#${row.id}** ${row.title} — ${suggestions.STATUS_LABELS[row.status] || row.status}`).join('\n')
              : 'No suggestions yet.',
          }),
        ],
      });
    }

    const result = await suggestions.setStatus(client, interaction.guild.id, interaction.options.getInteger('id', true), interaction.options.getString('status', true));
    if (!result.ok) return respond(interaction, { embeds: [embeds.error('No suggestion with that id.')] });
    return respond(interaction, { embeds: [embeds.success(`Suggestion **#${result.row.id}** is now **${suggestions.STATUS_LABELS[result.row.status]}**.`)] });
  },
};
