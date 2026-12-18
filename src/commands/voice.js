'use strict';

const { SlashCommandBuilder, ChannelType } = require('discord.js');
const tempvoice = require('../systems/tempvoice');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('voice')
    .setDescription('Join-to-create temporary voice channels')
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Choose the join channel')
        .addChannelOption((option) =>
          option.setName('hub').setDescription('The voice channel members join to create one').addChannelTypes(ChannelType.GuildVoice).setRequired(true),
        )
        .addChannelOption((option) =>
          option.setName('category').setDescription('Category the new channels are created in').addChannelTypes(ChannelType.GuildCategory),
        ),
    )
    .addSubcommand((sub) => sub.setName('status').setDescription('Show the current configuration'))
    .addSubcommand((sub) => sub.setName('disable').setDescription('Stop creating channels')),
  async execute({ interaction, client }) {
    guard(interaction, 'admin');
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;

    if (sub === 'setup') {
      const hub = interaction.options.getChannel('hub', true);
      const category = interaction.options.getChannel('category');
      const next = tempvoice.save(guild.id, { hub_channel_id: hub.id, category_id: category?.id || null, enabled: 1 });
      return respond(interaction, {
        embeds: [
          embeds.success(
            `Members who join <#${hub.id}> now get their own channel${next.category_id ? ` under <#${next.category_id}>` : ''}, with controls for lock, hide, limit and rename.`,
          ),
        ],
      });
    }

    if (sub === 'disable') {
      tempvoice.save(guild.id, { enabled: 0 });
      return respond(interaction, { embeds: [embeds.success('Join-to-create is off. Channels that already exist are left alone.')] });
    }

    const cfg = tempvoice.config(guild.id);
    return respond(interaction, {
      embeds: [
        embeds.info({
          section: 'VOICE',
          title: 'TEMPORARY VOICE',
          fields: [
            { name: 'Enabled', value: cfg.enabled ? 'Yes' : 'No', inline: true },
            { name: 'Hub', value: cfg.hub_channel_id ? `<#${cfg.hub_channel_id}>` : 'Not set', inline: true },
            { name: 'Category', value: cfg.category_id ? `<#${cfg.category_id}>` : 'Hub’s category', inline: true },
          ],
        }),
      ],
    });
  },
};
