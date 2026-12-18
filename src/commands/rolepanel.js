'use strict';

const { SlashCommandBuilder, ChannelType } = require('discord.js');
const rolePanels = require('../systems/rolePanels');
const embeds = require('../services/embeds');
const text = require('../ui/text');
const { UserError } = require('../core/errors');

const keyOption = (option) => option.setName('key').setDescription('Panel key, e.g. games').setRequired(true).setMaxLength(32).setAutocomplete(true);

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rolepanel')
    .setDescription('Self-assignable role panels')
    .addSubcommand((sub) => sub.setName('create').setDescription('Create a role panel')
      .addStringOption((o) => o.setName('key').setDescription('Short key, e.g. games').setRequired(true).setMaxLength(32))
      .addStringOption((o) => o.setName('title').setDescription('Heading members see').setRequired(true).setMaxLength(100))
      .addChannelOption((o) => o.setName('channel').setDescription('Where it will be posted').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addStringOption((o) => o.setName('mode').setDescription('How picking works').addChoices(
        { name: 'Toggle: pick to add, pick again to remove', value: 'toggle' },
        { name: 'Single: one role at a time', value: 'single' },
        { name: 'Add only: no removing from the panel', value: 'add-only' },
      ))
      .addStringOption((o) => o.setName('description').setDescription('Short explanation').setMaxLength(1000))
      .addIntegerOption((o) => o.setName('max_roles').setDescription('Most panel roles one member may hold').setMinValue(1).setMaxValue(25))
      .addRoleOption((o) => o.setName('required_role').setDescription('Only members with this role can use it')))
    .addSubcommand((sub) => sub.setName('add').setDescription('Offer a role on a panel (or update its label)')
      .addStringOption(keyOption)
      .addRoleOption((o) => o.setName('role').setDescription('Role to offer').setRequired(true))
      .addStringOption((o) => o.setName('label').setDescription('Name shown in the menu').setMaxLength(80))
      .addStringOption((o) => o.setName('description').setDescription('Hint shown under the name').setMaxLength(100))
      .addStringOption((o) => o.setName('emoji').setDescription('One emoji').setMaxLength(64)))
    .addSubcommand((sub) => sub.setName('remove').setDescription('Stop offering a role')
      .addStringOption(keyOption)
      .addRoleOption((o) => o.setName('role').setDescription('Role to remove from the panel').setRequired(true)))
    .addSubcommand((sub) => sub.setName('publish').setDescription('Post the panel, or update it in place')
      .addStringOption(keyOption)
      .addChannelOption((o) => o.setName('channel').setDescription('Move it to another channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((sub) => sub.setName('list').setDescription('All role panels'))
    .addSubcommand((sub) => sub.setName('delete').setDescription('Delete a panel and its message (members keep their roles)')
      .addStringOption(keyOption)),

  async autocomplete({ interaction }) {
    const typed = String(interaction.options.getFocused() || '').toLowerCase();
    const choices = rolePanels.list(interaction.guildId).filter((row) => row.menu_key.includes(typed)).slice(0, 25)
      .map((row) => ({ name: `${row.menu_key} · ${row.title}`.slice(0, 100), value: row.menu_key }));
    await interaction.respond(choices);
  },

  async execute({ interaction, client }) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const key = interaction.options.getString('key') || '';
    const reply = (embed) => (interaction.deferred ? interaction.editReply({ embeds: [embed] }) : interaction.reply({ embeds: [embed], ephemeral: true }));

    if (sub === 'create') {
      const row = rolePanels.create(guild, {
        key,
        title: interaction.options.getString('title', true),
        description: interaction.options.getString('description') || '',
        channelId: interaction.options.getChannel('channel', true).id,
        mode: interaction.options.getString('mode') || 'toggle',
        maxRoles: interaction.options.getInteger('max_roles'),
        requiredRoleId: interaction.options.getRole('required_role')?.id || null,
        actorId: interaction.user.id,
      });
      return reply(embeds.success(`Role panel **${row.menu_key}** created. Add roles with \`/rolepanel add key:${row.menu_key}\`, then \`/rolepanel publish\`.`));
    }
    if (sub === 'add') {
      const role = interaction.options.getRole('role', true);
      const opts = rolePanels.addOption(guild, key, {
        role,
        label: interaction.options.getString('label') || role.name,
        description: interaction.options.getString('description') || '',
        emoji: interaction.options.getString('emoji') || '',
        actorId: interaction.user.id,
      });
      return reply(embeds.success(`<@&${role.id}> is on **${key}** (${text.plural(opts.length, 'role')}). Run \`/rolepanel publish key:${key}\` to update the posted panel.`));
    }
    if (sub === 'remove') {
      const role = interaction.options.getRole('role', true);
      rolePanels.removeOption(guild, key, role.id, interaction.user.id);
      return reply(embeds.success(`<@&${role.id}> was removed from **${key}**. Members who have it keep it. Publish again to update the panel.`));
    }
    if (sub === 'publish') {
      await interaction.deferReply({ ephemeral: true });
      const result = await rolePanels.publish(client, guild, key, { channel: interaction.options.getChannel('channel'), actorId: interaction.user.id });
      const words = { created: 'posted', updated: 'updated in place', current: 'already up to date' };
      return reply(embeds.success(`**${key}** ${words[result.outcome]} in <#${result.channelId}>.`));
    }
    if (sub === 'list') {
      const rows = rolePanels.list(guild.id);
      return reply(embeds.info({
        section: 'Roles',
        title: 'Role panels',
        description: rows.length
          ? rows.map((row) => `**${row.menu_key}** · ${text.escape(row.title)} · ${text.plural(row.option_count, 'role')} · ${row.mode} · ${row.message_id ? `<#${row.channel_id}>` : 'not posted'}`).join('\n')
          : 'No role panels yet. Create one with `/rolepanel create`.',
      }));
    }
    if (sub === 'delete') {
      await interaction.deferReply({ ephemeral: true });
      await rolePanels.remove(client, guild, key, interaction.user.id);
      return reply(embeds.success(`Role panel **${key}** and its message were deleted. Nobody lost a role.`));
    }
    throw new UserError('Unknown role panel action.');
  },
};
