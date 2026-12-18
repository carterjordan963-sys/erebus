'use strict';

const { ChannelType, SlashCommandBuilder } = require('discord.js');
const { guard } = require('./shared');
const { UserError, setSetting, clearSetting } = require('../services/permissions');
const panels = require('../services/panels');
const embeds = require('../services/embeds');
const ui = require('../services/components');
const { respond } = require('../core/interactions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rules')
    .setDescription('Manage and publish the EREBUS server rules panel')
    .addSubcommand((sub) => sub.setName('publish').setDescription('Publish the rules panel in an existing channel').addChannelOption((option) => option.setName('channel').setDescription('Rules channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand((sub) => sub.setName('set').setDescription('Replace the rules shown in the panel').addStringOption((option) => option.setName('text').setDescription('Rules text; separate rules with new lines').setRequired(true).setMaxLength(3500)))
    .addSubcommand((sub) => sub.setName('reset').setDescription('Restore the default EREBUS rules'))
    .addSubcommand((sub) => sub.setName('preview').setDescription('Preview the rules panel privately')),

  async execute({ interaction, client }) {
    const sub = interaction.options.getSubcommand();
    guard(interaction, 'staff');
    const guildId = interaction.guildId;

    if (sub === 'set') {
      const text = interaction.options.getString('text', true).trim();
      if (text.length < 30) throw new UserError('Add a little more detail to the rules before saving them.');
      setSetting(guildId, 'rules.text', text);
      const state = panels.explain(await panels.syncOne(client, guildId, 'rules', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }));
      return respond(interaction, { embeds: [embeds.success(`The rules were saved. Panel refresh: **${state}**.`, 'Rules updated')], ephemeral: true });
    }

    if (sub === 'reset') {
      clearSetting(guildId, 'rules.text');
      const state = panels.explain(await panels.syncOne(client, guildId, 'rules', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }));
      return respond(interaction, { embeds: [embeds.success(`The default rules are restored. Panel refresh: **${state}**.`, 'Rules restored')], ephemeral: true });
    }

    if (sub === 'preview') {
      const payload = panels.preview('rules', guildId);
      if (!payload) throw new UserError('The rules panel could not be built.');
      return respond(interaction, ui.message(payload.components, { files: payload.files, ephemeral: true }));
    }

    const channel = interaction.options.getChannel('channel', true);
    if (channel.guildId !== guildId || !channel.isTextBased?.()) throw new UserError('Choose a text channel in this server.');
    panels.bind(guildId, 'rules', channel.id);
    const state = panels.explain(await panels.syncOne(client, guildId, 'rules', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }));
    return respond(interaction, { embeds: [embeds.success(`Rules panel target: <#${channel.id}>. Publish result: **${state}**.`, 'Rules panel')], ephemeral: true });
  },
};
