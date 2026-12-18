'use strict';

const { SlashCommandBuilder } = require('discord.js');
const polls = require('../systems/polls');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { parseDuration } = require('../utils/format');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create and close polls')
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Post a poll')
        .addStringOption((option) => option.setName('question').setDescription('What are we deciding?').setRequired(true).setMaxLength(200))
        .addStringOption((option) =>
          option.setName('options').setDescription('Options separated by | (2 to 5)').setRequired(true).setMaxLength(400),
        )
        .addStringOption((option) => option.setName('duration').setDescription('e.g. 6h, 2d. Empty means no close time.')),
    )
    .addSubcommand((sub) =>
      sub.setName('end').setDescription('Close a poll now').addIntegerOption((option) => option.setName('id').setDescription('Poll id').setRequired(true)),
    ),
  async execute({ interaction, client }) {
    guard(interaction, 'staff');

    if (interaction.options.getSubcommand() === 'end') {
      await interaction.deferReply({ ephemeral: true });
      const result = await polls.close(client, interaction.options.getInteger('id', true));
      return interaction.editReply({
        embeds: [result.ok ? embeds.success('Poll closed and results are shown on the message.') : embeds.warning('That poll was already closed or missing.')],
      });
    }

    const options = interaction.options
      .getString('options', true)
      .split('|')
      .map((value) => value.trim())
      .filter(Boolean);
    if (options.length < 2 || options.length > 5) {
      return respond(interaction, { embeds: [embeds.error('A poll needs between 2 and 5 options.')] });
    }

    const duration = interaction.options.getString('duration');
    const durationMs = duration ? parseDuration(duration) : null;
    await interaction.deferReply({ ephemeral: true });
    const result = await polls.create({
      client,
      guild: interaction.guild,
      channelId: interaction.channelId,
      authorId: interaction.user.id,
      question: interaction.options.getString('question', true),
      options,
      durationMs,
    });
    return interaction.editReply({ embeds: [embeds.success(`Poll **#${result.id}** is live.`)] });
  },
};
