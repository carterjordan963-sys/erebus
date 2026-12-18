'use strict';

const { SlashCommandBuilder } = require('discord.js');
const custom = require('../systems/custom');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { setSetting } = require('../services/permissions');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('custom')
    .setDescription('Server-specific commands and autoresponders')
    .addSubcommandGroup((group) =>
      group
        .setName('command')
        .setDescription('Prefix commands like !rules')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Create or replace a custom command')
            .addStringOption((option) => option.setName('name').setDescription('Command name, without the prefix').setRequired(true).setMaxLength(32))
            .addStringOption((option) => option.setName('response').setDescription('What it replies — {user} mentions the author').setRequired(true).setMaxLength(1500))
            .addBooleanOption((option) => option.setName('staff_only').setDescription('Only staff may use it')),
        )
        .addSubcommand((sub) =>
          sub.setName('remove').setDescription('Delete a custom command').addStringOption((option) => option.setName('name').setDescription('Command name').setRequired(true)),
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('Show every custom command')),
    )
    .addSubcommandGroup((group) =>
      group
        .setName('autoresponder')
        .setDescription('Reply automatically when a message contains text')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Add or replace an autoresponder')
            .addStringOption((option) => option.setName('trigger').setDescription('Text to look for').setRequired(true).setMaxLength(100))
            .addStringOption((option) => option.setName('response').setDescription('What to reply').setRequired(true).setMaxLength(1500)),
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Delete an autoresponder')
            .addStringOption((option) => option.setName('trigger').setDescription('Trigger text').setRequired(true)),
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('Show every autoresponder')),
    )
    .addSubcommand((sub) =>
      sub
        .setName('prefix')
        .setDescription('Change the command prefix')
        .addStringOption((option) => option.setName('prefix').setDescription('A short prefix, e.g. ! or ?').setRequired(true).setMaxLength(3)),
    ),
  async execute({ interaction }) {
    guard(interaction, 'admin');
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;

    if (sub === 'prefix') {
      const prefix = interaction.options.getString('prefix', true).trim();
      setSetting(guildId, 'custom.prefix', prefix);
      return respond(interaction, { embeds: [embeds.success(`Custom commands now start with **${prefix}**.`)] });
    }

    if (group === 'autoresponder') {
      if (sub === 'add') {
        const trigger = custom.addResponder(guildId, interaction.options.getString('trigger', true), interaction.options.getString('response', true));
        return respond(interaction, { embeds: [embeds.success(`Whenever a message contains **${trigger}**, I will reply.`)] });
      }
      if (sub === 'remove') {
        const removed = custom.removeResponder(guildId, interaction.options.getString('trigger', true));
        return respond(interaction, { embeds: [removed ? embeds.success('Autoresponder removed.') : embeds.warning('No autoresponder has that trigger.')] });
      }
      const rows = custom.responders(guildId);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'CUSTOM',
            title: 'AUTORESPONDERS',
            description: rows.length ? rows.map((row) => `**${row.trigger}** — ${row.body.slice(0, 80)}`).join('\n') : 'None yet.',
          }),
        ],
      });
    }

    if (sub === 'add') {
      const name = custom.addCommand(guildId, {
        name: interaction.options.getString('name', true),
        body: interaction.options.getString('response', true),
        restricted: interaction.options.getBoolean('staff_only') ? 1 : 0,
        createdBy: interaction.user.id,
      });
      return respond(interaction, { embeds: [embeds.success(`**${custom.prefix(guildId)}${name}** is ready.`)] });
    }

    if (sub === 'remove') {
      const removed = custom.removeCommand(guildId, interaction.options.getString('name', true));
      return respond(interaction, { embeds: [removed ? embeds.success('Custom command removed.') : embeds.warning('No custom command has that name.')] });
    }

    const rows = custom.listCommands(guildId);
    return respond(interaction, {
      embeds: [
        embeds.info({
          section: 'CUSTOM',
          title: 'CUSTOM COMMANDS',
          description: rows.length
            ? rows.map((row) => `**${custom.prefix(guildId)}${row.name}**${row.restricted ? ' — staff only' : ''} — ${row.body.slice(0, 80)}`).join('\n')
            : `None yet. The prefix is **${custom.prefix(guildId)}**.`,
        }),
      ],
    });
  },
};
