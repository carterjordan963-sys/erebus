'use strict';

const { SlashCommandBuilder } = require('discord.js');
const automation = require('../systems/automation');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('automation')
    .setDescription('Event-driven workflows')
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Create a workflow')
        .addStringOption((option) => option.setName('name').setDescription('A name you will recognise').setRequired(true).setMaxLength(60))
        .addStringOption((option) =>
          option
            .setName('trigger')
            .setDescription('When it runs')
            .setRequired(true)
            .addChoices(
              { name: 'A member joins', value: 'member.join' },
              { name: 'A message contains text', value: 'message.contains' },
              { name: 'A member receives a role', value: 'member.role_add' },
            ),
        )
        .addStringOption((option) => option.setName('contains').setDescription('Text a message must contain (message trigger)').setMaxLength(200))
        .addRoleOption((option) => option.setName('trigger_role').setDescription('Role that must be added (role trigger)'))
        .addRoleOption((option) => option.setName('add_role').setDescription('Role to give the member'))
        .addRoleOption((option) => option.setName('remove_role').setDescription('Role to remove from the member'))
        .addChannelOption((option) => option.setName('channel').setDescription('Channel for the message action').addChannelTypes(0))
        .addStringOption((option) => option.setName('message').setDescription('Message to send — {user} mentions them').setMaxLength(900))
        .addBooleanOption((option) => option.setName('dm').setDescription('Also send the message privately to the member'))
        .addIntegerOption((option) => option.setName('cooldown').setDescription('Seconds before it can run again for the same member').setMinValue(0).setMaxValue(604800)),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Show every workflow'))
    .addSubcommand((sub) =>
      sub.setName('remove').setDescription('Delete a workflow').addStringOption((option) => option.setName('name').setDescription('Workflow name').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('toggle')
        .setDescription('Turn a workflow on or off')
        .addStringOption((option) => option.setName('name').setDescription('Workflow name').setRequired(true))
        .addBooleanOption((option) => option.setName('enabled').setDescription('On or off').setRequired(true)),
    ),
  async execute({ interaction }) {
    guard(interaction, 'admin');
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;

    if (sub === 'list') {
      const rows = automation.list(guildId);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'AUTOMATION',
            title: 'WORKFLOWS',
            description: rows.length
              ? rows
                  .map(
                    (row) =>
                      `**${row.name}** — ${row.trigger}${row.enabled ? '' : ' (off)'} • ${row.actions.length} action${row.actions.length === 1 ? '' : 's'} • ran ${row.runs} times`,
                  )
                  .join('\n')
              : 'No workflows yet. Create one with `/automation add`.',
          }),
        ],
      });
    }

    if (sub === 'remove') {
      const removed = automation.remove(guildId, interaction.options.getString('name', true));
      return respond(interaction, { embeds: [removed ? embeds.success('Workflow deleted.') : embeds.warning('No workflow with that name.')] });
    }

    if (sub === 'toggle') {
      const name = interaction.options.getString('name', true);
      const enabled = interaction.options.getBoolean('enabled', true);
      const row = automation.toggle(guildId, name, enabled);
      return respond(interaction, {
        embeds: [row ? embeds.success(`**${name}** is now ${enabled ? 'on' : 'off'}.`) : embeds.warning('No workflow with that name.')],
      });
    }

    const name = interaction.options.getString('name', true);
    const trigger = interaction.options.getString('trigger', true);
    const conditions = {};
    const contains = interaction.options.getString('contains');
    const triggerRole = interaction.options.getRole('trigger_role');
    if (contains) conditions.contains = contains;
    if (triggerRole) conditions.roleAddedId = triggerRole.id;

    const actions = [];
    const addRole = interaction.options.getRole('add_role');
    const removeRole = interaction.options.getRole('remove_role');
    const channel = interaction.options.getChannel('channel');
    const message = interaction.options.getString('message');
    if (addRole) actions.push({ type: 'add_role', roleId: addRole.id });
    if (removeRole) actions.push({ type: 'remove_role', roleId: removeRole.id });
    if (message && !channel) {
      return respond(interaction, { embeds: [embeds.warning('Choose an explicit destination channel for the public message action. EREBUS will not guess a channel or post automation messages into your welcome channel.')] });
    }
    if (message) actions.push({ type: 'send_message', channelId: channel.id, body: message });
    if (message && interaction.options.getBoolean('dm')) actions.push({ type: 'dm_member', body: message });

    if (!actions.length) {
      return respond(interaction, { embeds: [embeds.warning('Add at least one action: a role, a message, or both.')] });
    }
    if (trigger === 'message.contains' && !conditions.contains) {
      return respond(interaction, { embeds: [embeds.warning('A message trigger needs the text to look for.')] });
    }
    if (trigger === 'member.role_add' && !conditions.roleAddedId) {
      return respond(interaction, { embeds: [embeds.warning('A role trigger needs the role that starts it.')] });
    }

    automation.add(guildId, {
      name,
      trigger,
      conditions,
      actions,
      cooldownMs: (interaction.options.getInteger('cooldown') ?? 60) * 1000,
      guild: interaction.guild,
    });

    return respond(interaction, {
      embeds: [
        embeds.success(
          `**${name}** is live. It runs on **${trigger}** with ${actions.length} action${actions.length === 1 ? '' : 's'}, at most once per member per cooldown window.`,
        ),
      ],
    });
  },
};
