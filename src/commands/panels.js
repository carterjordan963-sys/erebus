'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, SlashCommandBuilder } = require('discord.js');
const panels = require('../services/panels');
const privacy = require('../panels/privacy');
const embeds = require('../services/embeds');
const text = require('../ui/text');
const ui = require('../services/components');
const { cid } = require('../core/interactions');
const { UserError } = require('../core/errors');

const KEY_CHOICES = panels.keys().map((key) => ({ name: key === 'ticketTranscripts' ? 'Ticket transcript archive' : key, value: key }));

function statusLine(key, row, status) {
  const where = row?.channel_id ? `<#${row.channel_id}>` : 'not bound';
  return `**${key}** · ${where} · ${panels.explain(status)}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('panels')
    .setDescription('Manage the permanent channel panels')
    .addSubcommand((sub) => sub.setName('list').setDescription('Every panel, where it is and its last known state'))
    .addSubcommand((sub) => sub.setName('status').setDescription('Check every panel against its current design right now')
      .addStringOption((option) => option.setName('panel').setDescription('Show one panel’s recent deployments').addChoices(...KEY_CHOICES)))
    .addSubcommand((sub) => sub.setName('setup').setDescription('Find existing channels by name and bind the panels to them'))
    .addSubcommand((sub) => sub.setName('preview').setDescription('See a panel without posting it')
      .addStringOption((option) => option.setName('panel').setDescription('Which panel').setRequired(true).addChoices(...KEY_CHOICES)))
    .addSubcommand((sub) => sub.setName('sync').setDescription('Re-render panels and update them in place')
      .addStringOption((option) => option.setName('panel').setDescription('One panel, or all when empty').addChoices(...KEY_CHOICES)))
    .addSubcommand((sub) => sub.setName('repair').setDescription('Update stale panels and re-post deleted ones')
      .addStringOption((option) => option.setName('panel').setDescription('One panel, or all when empty').addChoices(...KEY_CHOICES)))
    .addSubcommand((sub) => sub.setName('bind').setDescription('Attach a panel to a channel')
      .addStringOption((option) => option.setName('panel').setDescription('Which panel').setRequired(true).addChoices(...KEY_CHOICES))
      .addChannelOption((option) => option.setName('channel').setDescription('Where it belongs').addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand((sub) => sub.setName('disable').setDescription('Stop updating a panel (its message stays)')
      .addStringOption((option) => option.setName('panel').setDescription('Which panel').setRequired(true).addChoices(...KEY_CHOICES))),

  async execute({ interaction, client }) {
    const sub = interaction.options.getSubcommand(false) || 'list';
    const guild = interaction.guild;
    const reply = (payload) => (interaction.deferred ? interaction.editReply(payload) : interaction.reply({ ...payload, ephemeral: true }));

    if (sub === 'setup') {
      const entries = Object.entries(panels.suggest(guild));
      if (!entries.length) {
        return reply({ embeds: [embeds.warning('No unbound panel matched a channel by name. Bind one with `/panels bind` or the Control Center’s Channels page.')] });
      }
      return reply({
        embeds: [embeds.info({
          section: 'Panels',
          title: 'Panel setup',
          description: 'These existing channels look like the right home for each panel. Nothing is created, renamed or deleted: applying binds the panels and posts their messages. Private panels are checked first.',
          fields: [{ name: 'Proposed', value: entries.map(([key, channelId]) => `**${key}** → <#${channelId}>`).join('\n') }],
        })],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(cid('panels', 'applySetup')).setLabel('Apply and post panels').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId(cid('panels', 'cancelSetup')).setLabel('Dismiss').setStyle(ButtonStyle.Secondary),
        )],
      });
    }

    if (sub === 'list') {
      const rows = panels.list(guild.id);
      const lines = panels.keys().map((key) => {
        const row = rows.find((entry) => entry.panel_key === key);
        if (!row) return `**${key}** · not bound`;
        if (!row.active) return `**${key}** · <#${row.channel_id}> · disabled`;
        return `${statusLine(key, row, row.status || 'UNKNOWN')}${row.last_success_at ? ` · last confirmed ${text.relative(row.last_success_at)}` : ''}`;
      });
      return reply({ embeds: [embeds.info({ section: 'Panels', title: 'Panel registry', description: lines.join('\n'), footerNote: 'Stored state · /panels status checks live' })] });
    }

    if (sub === 'status') {
      await interaction.deferReply({ ephemeral: true });
      const key = interaction.options.getString('panel');
      if (key) {
        const row = panels.row(guild.id, key);
        const history = panels.deployments(guild.id, key, 6);
        return reply({ embeds: [embeds.info({
          section: 'Panels',
          title: `Panel: ${key}`,
          fields: [
            { name: 'Where', value: row?.channel_id ? `<#${row.channel_id}>` : 'not bound', inline: true },
            { name: 'State', value: panels.explain(row?.status || (row ? 'UNKNOWN' : 'UNCONFIGURED')), inline: true },
            row?.last_error_message ? { name: 'Last problem', value: text.truncate(row.last_error_message, 500) } : null,
            { name: 'Recent deployments', value: history.length
              ? history.map((entry) => `${text.relative(entry.created_at)} · ${entry.trigger || 'sync'} · ${panels.explain(entry.status)}${entry.verified ? ' · read back ok' : ''}${entry.error_message ? ` · ${text.truncate(entry.error_message, 80)}` : ''}`).join('\n')
              : 'None recorded yet.' },
          ].filter(Boolean),
        })] });
      }
      const report = await panels.audit(client, guild.id);
      const lines = report.map((entry) => `${statusLine(entry.key, { channel_id: entry.channelId }, entry.status)}${entry.duplicates?.length ? ` (${entry.duplicates.length} older cop${entry.duplicates.length === 1 ? 'y' : 'ies'})` : ''}`);
      const stale = report.filter((entry) => entry.status === panels.STATUS.UPDATE_REQUIRED).length;
      return reply({ embeds: [embeds.info({
        section: 'Panels',
        title: 'Live panel check',
        description: lines.join('\n'),
        footerNote: stale ? `${stale} need an update · run /panels repair` : 'Compared with the current design and data',
      })] });
    }

    if (sub === 'bind') {
      const key = interaction.options.getString('panel', true);
      const channel = interaction.options.getChannel('channel', true);
      const definition = panels.definitions[key];
      if (definition?.privacy && definition.privacy !== 'public') {
        const check = privacy.validate(guild, channel, { purpose: definition.privacy });
        if (!check.ok) throw new UserError(`<#${channel.id}> cannot hold the ${key} panel:\n${text.bullets(privacy.describe(check))}`);
      }
      await interaction.deferReply({ ephemeral: true });
      panels.bind(guild.id, key, channel.id);
      const status = await panels.syncOne(client, guild.id, key, { force: true, repair: true, trigger: 'command', actorId: interaction.user.id });
      return reply({ embeds: [embeds.success(`**${key}** is bound to <#${channel.id}>. ${panels.explain(status)}.`)] });
    }

    if (sub === 'preview') {
      const preview = panels.preview(interaction.options.getString('panel', true), guild.id);
      if (!preview) throw new UserError('Unknown panel.');
      return interaction.reply(ui.message(preview.components, { ephemeral: true, files: preview.files }));
    }

    if (sub === 'disable') {
      const key = interaction.options.getString('panel', true);
      panels.deactivate(guild.id, key);
      return reply({ embeds: [embeds.success(`**${key}** will no longer be updated. Its message stays where it is.`)] });
    }

    const key = interaction.options.getString('panel');
    await interaction.deferReply({ ephemeral: true });
    const result = await panels.syncGuild(client, guild.id, {
      keys: key ? [key] : undefined,
      force: sub === 'sync',
      repair: true,
      trigger: sub,
      actorId: interaction.user.id,
    });
    const rows = panels.list(guild.id);
    const lines = Object.entries(result)
      .filter(([, status]) => key || ![panels.STATUS.UNCONFIGURED, panels.STATUS.RETIRED].includes(status))
      .map(([name, status]) => statusLine(name, rows.find((row) => row.panel_key === name), status));
    return reply({ embeds: [embeds.info({ section: 'Panels', title: sub === 'sync' ? 'Panels re-rendered' : 'Panels repaired', description: lines.join('\n') || 'No panels are bound yet.' })] });
  },
};
