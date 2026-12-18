'use strict';

const { SlashCommandBuilder, ChannelType } = require('discord.js');
const announcements = require('../systems/announcements');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Publish an announcement')
    .addSubcommand((sub) =>
      sub
        .setName('send')
        .setDescription('Publish now')
        .addChannelOption((option) => option.setName('channel').setDescription('Where').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((option) => option.setName('title').setDescription('Heading').setRequired(true).setMaxLength(120))
        .addStringOption((option) => option.setName('body').setDescription('The announcement').setRequired(true).setMaxLength(3000)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('preview')
        .setDescription('See it before it goes out')
        .addStringOption((option) => option.setName('title').setDescription('Heading').setRequired(true).setMaxLength(120))
        .addStringOption((option) => option.setName('body').setDescription('The announcement').setRequired(true).setMaxLength(3000)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('schedule')
        .setDescription('Publish later')
        .addChannelOption((option) => option.setName('channel').setDescription('Where').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((option) => option.setName('in').setDescription('Delay, e.g. 30m, 4h, 2d').setRequired(true))
        .addStringOption((option) => option.setName('title').setDescription('Heading').setRequired(true).setMaxLength(120))
        .addStringOption((option) => option.setName('body').setDescription('The announcement').setRequired(true).setMaxLength(3000)),
    ),
  async execute({ interaction, client }) {
    guard(interaction, 'staff');
    const sub = interaction.options.getSubcommand();
    const title = interaction.options.getString('title', true);
    const body = interaction.options.getString('body', true);

    if (sub === 'preview') {
      return respond(interaction, {
        embeds: [
          announcements.buildAnnouncement({ title, body, authorId: interaction.user.id }),
          embeds.info({ title: 'Preview only', description: 'Nothing was published.' }),
        ],
      });
    }

    if (sub === 'send') {
      const channel = interaction.options.getChannel('channel', true);
      await interaction.deferReply({ ephemeral: true });
      await announcements.publish({ client, guild: interaction.guild, channelId: channel.id, title, body, authorId: interaction.user.id });
      return interaction.editReply({ embeds: [embeds.success(`Published in <#${channel.id}>.`)] });
    }

    const { parseDuration } = require('../utils/format');
    const delay = parseDuration(interaction.options.getString('in', true));
    if (!delay) return respond(interaction, { embeds: [embeds.error('Use a delay like `30m`, `4h` or `2d`.')] });
    const channel = interaction.options.getChannel('channel', true);
    announcements.scheduleAnnouncement({
      guildId: interaction.guild.id,
      channelId: channel.id,
      title,
      body,
      authorId: interaction.user.id,
      runAt: Date.now() + delay,
    });
    return respond(interaction, {
      embeds: [embeds.success(`Scheduled for <t:${Math.floor((Date.now() + delay) / 1000)}:f> in <#${channel.id}>. It survives a restart.`)],
    });
  },
};
