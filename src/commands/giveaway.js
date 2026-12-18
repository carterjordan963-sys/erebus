'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const giveaways = require('../systems/giveaways');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { parseDuration } = require('../utils/format');
const { setting, requireBotPerm } = require('../services/permissions');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Run and manage giveaways')
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('Start a giveaway')
        .addStringOption((option) => option.setName('prize').setDescription('What is being given away').setRequired(true).setMaxLength(100))
        .addStringOption((option) => option.setName('duration').setDescription('e.g. 30m, 6h, 2d').setRequired(true))
        .addIntegerOption((option) => option.setName('winners').setDescription('How many winners').setMinValue(1).setMaxValue(20))
        .addStringOption((option) => option.setName('description').setDescription('Extra detail shown above the entry button').setMaxLength(400))
        .addRoleOption((option) => option.setName('required_role').setDescription('Only this role can enter'))
        .addIntegerOption((option) => option.setName('min_account_days').setDescription('Minimum account age in days').setMinValue(1))
        .addChannelOption((option) => option.setName('channel').setDescription('Where to post it').addChannelTypes(0)),
    )
    .addSubcommand((sub) =>
      sub.setName('end').setDescription('End a giveaway now').addIntegerOption((option) => option.setName('id').setDescription('Giveaway id').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reroll')
        .setDescription('Draw new winners')
        .addIntegerOption((option) => option.setName('id').setDescription('Giveaway id').setRequired(true)),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Show active giveaways')),
  async execute({ interaction, client }) {
    guard(interaction, 'staff');
    const sub = interaction.options.getSubcommand();

    if (sub === 'create') {
      const durationMs = parseDuration(interaction.options.getString('duration'));
      if (!durationMs) return respond(interaction, { embeds: [embeds.error('Use a duration like `30m`, `6h` or `2d`.')] });

      const channel = interaction.options.getChannel('channel') || interaction.channel;
      requireBotPerm(channel, [PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks], 'Send Messages and Embed Links');

      await interaction.deferReply({ ephemeral: true });
      const role = interaction.options.getRole('required_role');
      const result = await giveaways.create({
        client,
        guild: interaction.guild,
        channelId: channel.id,
        hostId: interaction.user.id,
        prize: interaction.options.getString('prize'),
        description: interaction.options.getString('description'),
        durationMs,
        winners: interaction.options.getInteger('winners') || 1,
        requirements: {
          roleId: role?.id,
          minAccountAgeDays: interaction.options.getInteger('min_account_days') || undefined,
        },
      });
      return interaction.editReply({ embeds: [embeds.success(`Giveaway **#${result.id}** is live in <#${channel.id}>.`)] });
    }

    if (sub === 'end' || sub === 'reroll') {
      await interaction.deferReply({ ephemeral: true });
      const result = await giveaways.end(client, interaction.options.getInteger('id'), { reroll: sub === 'reroll' });
      if (!result.ok) return interaction.editReply({ embeds: [embeds.error(result.reason)] });
      return interaction.editReply({
        embeds: [
          embeds.success(
            result.winners.length ? `Winners: ${result.winners.map((id) => `<@${id}>`).join(', ')}` : 'No valid entries, so no winner was drawn.',
          ),
        ],
      });
    }

    const active = giveaways.active(interaction.guild.id);
    return respond(interaction, {
      embeds: [
        embeds.info({
          section: 'GIVEAWAY',
          title: 'ACTIVE GIVEAWAYS',
          description: active.length
            ? active.map((row) => `**#${row.id}** ${row.prize} — ends <t:${Math.floor(row.ends_at / 1000)}:R> (${giveaways.entries(row.id)} entries)`).join('\n')
            : 'Nothing running right now.',
        }),
      ],
    });
  },
};
