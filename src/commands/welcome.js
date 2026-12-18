'use strict';

const { SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const welcome = require('../systems/welcome');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { setSetting, clearSetting, setting } = require('../services/permissions');
const { guard } = require('./shared');

const REQUIRED_CHANNEL_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
];

function missingPermissions(channel, botMember) {
  return REQUIRED_CHANNEL_PERMISSIONS.filter((permission) => !botMember || !channel.permissionsFor(botMember)?.has(permission));
}

function permissionNames(values) {
  return values.map((permission) => Object.entries(PermissionFlagsBits).find(([, value]) => value === permission)?.[0] || 'required permission');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('welcome')
    .setDescription('Configure EREBUS welcome messages')
    .addSubcommand((sub) => sub.setName('preview').setDescription('Preview the welcome card privately'))
    .addSubcommand((sub) => sub.setName('test').setDescription('Send a test to the configured welcome channel'))
    .addSubcommand((sub) => sub.setName('settings').setDescription('Show the current welcome configuration'))
    .addSubcommand((sub) => sub.setName('channel').setDescription('Choose the channel for new-member welcomes')
      .addChannelOption((option) => option.setName('destination').setDescription('A text or announcement channel')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)))
    .addSubcommand((sub) => sub.setName('toggle').setDescription('Enable or pause automatic welcome messages')
      .addBooleanOption((option) => option.setName('enabled').setDescription('On or off').setRequired(true)))
    .addSubcommand((sub) => sub
      .setName('message')
      .setDescription('Customize the welcome text')
      .addStringOption((option) => option.setName('text').setDescription('Use {server}, {member}, {username} and {memberCount}')
        .setRequired(true).setMaxLength(500)))
    .addSubcommand((sub) => sub.setName('reset').setDescription('Restore the default EREBUS welcome text')),

  async execute({ interaction }) {
    guard(interaction, 'admin');
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;

    if (sub === 'settings') {
      const channelId = setting(guildId, 'channels.welcome', null);
      const channel = channelId ? await interaction.guild.channels.fetch(String(channelId)).catch(() => null) : null;
      const missing = channel ? missingPermissions(channel, interaction.guild.members.me) : [];
      const configured = Boolean(channelId);
      const enabled = setting(guildId, 'welcome.enabled', true) !== false;
      const destination = channel
        ? `<#${channel.id}>`
        : configured
          ? 'Saved channel is missing or inaccessible'
          : 'Not configured — automatic welcome messages are paused';
      const status = enabled && channel ? 'Enabled' : 'Paused';
      const permissionStatus = missing.length
        ? `\n**Missing bot permissions:** ${permissionNames(missing).join(', ')}`
        : '';
      const customMessage = setting(guildId, 'welcome.message', null) ? 'Customized' : 'Default EREBUS greeting';
      return respond(interaction, {
        embeds: [embeds.info({
          section: 'WELCOME',
          title: 'WELCOME CONFIGURATION',
          description: `**Status:** ${status}\n**Destination:** ${destination}\n**Message:** ${customMessage}${permissionStatus}\n\nUse \`/welcome channel\` to select a destination and \`/welcome toggle\` to pause or resume automatic welcomes. EREBUS never sends welcome messages to member DMs.`,
        })],
      });
    }

    if (sub === 'channel') {
      const channel = interaction.options.getChannel('destination', true);
      if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) || channel.guildId !== guildId) {
        return respond(interaction, { embeds: [embeds.error('Choose a text or announcement channel in this server.')] });
      }
      const missing = missingPermissions(channel, interaction.guild.members.me);
      if (missing.length) {
        return respond(interaction, {
          embeds: [embeds.error(`I cannot post welcome messages in <#${channel.id}> yet. Grant me **${permissionNames(missing).join(', ')}**. The previous destination was not changed.`)],
        });
      }
      setSetting(guildId, 'channels.welcome', channel.id);
      setSetting(guildId, 'welcome.enabled', true);
      return respond(interaction, { embeds: [embeds.success(`New-member welcomes will be posted in <#${channel.id}>. Automatic welcomes are enabled. Use \`/welcome test\` to verify the card.`)] });
    }

    if (sub === 'toggle') {
      const enabled = interaction.options.getBoolean('enabled', true);
      if (enabled) {
        const channelId = setting(guildId, 'channels.welcome', null);
        const channel = channelId ? await interaction.guild.channels.fetch(String(channelId)).catch(() => null) : null;
        if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
          return respond(interaction, { embeds: [embeds.error('Choose a valid welcome channel with `/welcome channel` before enabling automatic welcomes.')] });
        }
        const missing = missingPermissions(channel, interaction.guild.members.me);
        if (missing.length) {
          return respond(interaction, { embeds: [embeds.error(`I cannot post in <#${channel.id}>. Grant me **${permissionNames(missing).join(', ')}** before enabling welcomes.`)] });
        }
      }
      setSetting(guildId, 'welcome.enabled', enabled);
      return respond(interaction, { embeds: [enabled
        ? embeds.success('Automatic welcome messages are enabled. New members will be greeted in the configured welcome channel.')
        : embeds.info({ title: 'WELCOME MESSAGES PAUSED', description: 'Automatic welcome messages are paused. Your channel and message configuration have been kept.' })] });
    }

    if (sub === 'preview') {
      return respond(interaction, welcome.buildPreview(interaction.member));
    }

    if (sub === 'test') {
      await interaction.deferReply({ ephemeral: true });
      try {
        const result = await welcome.deliver(interaction.member, { test: true });
        if (!result.ok) {
          const reason = result.skipped === 'not-configured'
            ? 'No welcome channel is configured. Select one with `/welcome channel` first.'
            : result.skipped === 'disabled'
              ? 'Automatic welcomes are paused. Use `/welcome toggle enabled:true` to resume them before testing.'
              : 'The test could not be delivered.';
          return interaction.editReply({ embeds: [embeds.warning(reason)] });
        }
        return interaction.editReply({ embeds: [embeds.success(`Test welcome sent to <#${result.channelId}>.`)] });
      } catch (error) {
        return interaction.editReply({ embeds: [embeds.error(`Welcome test failed. Check channel permissions.\n\`${String(error?.message || error).slice(0, 180)}\``)] });
      }
    }

    if (sub === 'message') {
      const text = interaction.options.getString('text', true).trim();
      if (!text) return respond(interaction, { embeds: [embeds.error('Welcome text cannot be empty.')] });
      setSetting(guildId, 'welcome.message', text);
      return respond(interaction, { embeds: [embeds.success('Welcome text saved. Use `/welcome preview` to see the result.')] });
    }

    // reset
    clearSetting(guildId, 'welcome.message');
    return respond(interaction, { embeds: [embeds.success('The default EREBUS welcome text has been restored.')] });
  },
};
