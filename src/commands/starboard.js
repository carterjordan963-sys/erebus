'use strict';

const { SlashCommandBuilder } = require('discord.js');
const starboard = require('../systems/starboard');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('starboard')
    .setDescription('Highlight messages that get enough reactions')
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Choose the channel and reaction')
        .addChannelOption((option) => option.setName('channel').setDescription('Where highlights are posted').addChannelTypes(0).setRequired(true))
        .addStringOption((option) => option.setName('emoji').setDescription('The reaction to count (default ⭐)').setMaxLength(60))
        .addIntegerOption((option) => option.setName('threshold').setDescription('Reactions needed').setMinValue(1).setMaxValue(50)),
    )
    .addSubcommand((sub) => sub.setName('status').setDescription('Show the current starboard settings'))
    .addSubcommand((sub) => sub.setName('disable').setDescription('Turn the starboard off')),
  async execute({ interaction }) {
    guard(interaction, 'admin');
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;

    if (sub === 'setup') {
      const channel = interaction.options.getChannel('channel', true);
      const emoji = interaction.options.getString('emoji') || '⭐';
      const threshold = interaction.options.getInteger('threshold') || 3;
      const next = starboard.save(guildId, { channel_id: channel.id, emoji, threshold, enabled: 1 });
      return respond(interaction, {
        embeds: [
          embeds.success(`Highlights now go to <#${channel.id}> at **${next.threshold}** ${next.emoji}. The reaction is matched exactly, so use the same emoji members should react with.`),
        ],
      });
    }

    if (sub === 'disable') {
      starboard.save(guildId, { enabled: 0 });
      return respond(interaction, { embeds: [embeds.success('The starboard is off. Existing entries stay in the database.')] });
    }

    const cfg = starboard.config(guildId);
    return respond(interaction, {
      embeds: [
        embeds.info({
          section: 'STARBOARD',
          title: 'STARBOARD STATUS',
          fields: [
            { name: 'Enabled', value: cfg.enabled ? 'Yes' : 'No', inline: true },
            { name: 'Channel', value: cfg.channel_id ? `<#${cfg.channel_id}>` : 'Not set', inline: true },
            { name: 'Reaction', value: cfg.emoji, inline: true },
            { name: 'Threshold', value: String(cfg.threshold), inline: true },
          ],
        }),
      ],
    });
  },
};
