'use strict';

const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');
const renamer = require('../systems/renamer');
const { UserError } = require('../services/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rename')
    .setDescription('Generate and manage unique recent-member server nicknames')
    .addSubcommand((sub) => sub
      .setName('all')
      .setDescription('Preview unique gamer-style nicknames for members who joined recently')
      .addIntegerOption((option) => option
        .setName('days')
        .setDescription('Include members who joined within this many days (default 7)')
        .setMinValue(1)
        .setMaxValue(7)))
    .addSubcommand((sub) => sub
      .setName('status')
      .setDescription('Check a nickname batch and its results')
      .addIntegerOption((option) => option.setName('job_id').setDescription('Nickname batch number').setRequired(true).setMinValue(1)))
    .addSubcommand((sub) => sub
      .setName('restore')
      .setDescription('Preview restoring the original nicknames from a completed batch')
      .addIntegerOption((option) => option.setName('job_id').setDescription('Nickname batch number').setRequired(true).setMinValue(1))),

  async execute({ interaction }) {
    guard(interaction, 'staff');
    const sub = interaction.options.getSubcommand();
    await interaction.deferReply({ ephemeral: true });

    if (sub === 'all') {
      const days = interaction.options.getInteger('days') || 7;
      const preview = await renamer.createPreview({ guild: interaction.guild, actorId: interaction.user.id, days });
      const components = preview.candidates.length ? [renamer.buttonRow(preview.id, 'apply')] : [];
      return interaction.editReply({
        embeds: [renamer.previewEmbed(preview)],
        components,
        allowedMentions: { parse: [] },
      });
    }

    const jobId = interaction.options.getInteger('job_id', true);
    const summary = renamer.summarize(jobId, interaction.guildId);
    if (!summary) throw new UserError(`Nickname batch #${jobId} was not found in this server.`);

    if (sub === 'status') {
      return interaction.editReply({ embeds: [renamer.statusEmbed(summary)] });
    }

    if (!['completed', 'partial'].includes(summary.job.status)) {
      throw new UserError(`Batch #${jobId} is ${summary.job.status}; only completed or partially completed batches can be restored.`);
    }
    const count = Number(summary.counts.applied || 0);
    if (!count) throw new UserError(`Batch #${jobId} has no applied nicknames available to restore.`);
    return interaction.editReply({
      embeds: [embeds.warning(`This will restore original server nicknames for up to **${count.toLocaleString()}** members in batch **#${jobId}**. If a member's nickname changed after EREBUS applied its handle, the newer value will be preserved.`, 'Review nickname restoration')],
      components: [renamer.buttonRow(jobId, 'restore')],
    });
  },
};
