'use strict';

const { SlashCommandBuilder } = require('discord.js');
const reminders = require('../systems/reminders');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { parseDuration, formatDuration } = require('../utils/format');
const { guard } = require('./shared');

const REPEATS = {
  none: null,
  daily: 86_400_000,
  weekly: 604_800_000,
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('reminder')
    .setDescription('Never forget a thing again')
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Set a reminder')
        .addStringOption((option) => option.setName('when').setDescription('e.g. 10m, 2h, 3d').setRequired(true))
        .addStringOption((option) => option.setName('what').setDescription('What to remind you about').setRequired(true).setMaxLength(900))
        .addStringOption((option) =>
          option
            .setName('repeat')
            .setDescription('Repeat this reminder')
            .addChoices({ name: 'Once', value: 'none' }, { name: 'Every day', value: 'daily' }, { name: 'Every week', value: 'weekly' }),
        ),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Show your pending reminders'))
    .addSubcommand((sub) =>
      sub.setName('cancel').setDescription('Cancel a reminder').addIntegerOption((option) => option.setName('id').setDescription('Reminder id').setRequired(true)),
    ),
  async execute({ interaction }) {
    guard(interaction, 'user');
    const sub = interaction.options.getSubcommand();

    if (sub === 'set') {
      const duration = parseDuration(interaction.options.getString('when', true));
      if (!duration) return respond(interaction, { embeds: [embeds.error('Use a duration like `10m`, `2h` or `3d`.')] });
      const repeat = REPEATS[interaction.options.getString('repeat') || 'none'];
      const id = reminders.create({
        guildId: interaction.guildId,
        userId: interaction.user.id,
        body: interaction.options.getString('what', true),
        runAt: Date.now() + duration,
        repeatMs: repeat,
      });
      return respond(interaction, {
        embeds: [
          embeds.success(
            `Reminder **#${id}** set for <t:${Math.floor((Date.now() + duration) / 1000)}:f> (${formatDuration(duration)}${repeat ? ', repeating' : ''}). I will message you privately.`,
          ),
        ],
      });
    }

    if (sub === 'list') {
      const rows = reminders.list(interaction.user.id);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'REMINDERS',
            title: 'YOUR REMINDERS',
            description: rows.length
              ? rows
                  .map(
                    (row) =>
                      `**#${row.id}** — <t:${Math.floor(row.run_at / 1000)}:R>${row.repeat_ms ? ' • repeating' : ''}\n${row.body.slice(0, 120)}`,
                  )
                  .join('\n\n')
              : 'You have no pending reminders. Set one with `/reminder set`.',
          }),
        ],
      });
    }

    const cancelled = reminders.cancel(interaction.options.getInteger('id', true), interaction.user.id);
    return respond(interaction, {
      embeds: [cancelled ? embeds.success('Reminder cancelled.') : embeds.warning('No pending reminder with that id belongs to you.')],
    });
  },
};
