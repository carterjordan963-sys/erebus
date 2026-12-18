'use strict';

const { SlashCommandBuilder, ChannelType } = require('discord.js');
const templates = require('../systems/templates');
const embeds = require('../services/embeds');
const ui = require('../services/components');
const text = require('../ui/text');
const { UserError } = require('../core/errors');

const nameOption = (option) => option.setName('name').setDescription('Template name').setRequired(true).setMaxLength(32).setAutocomplete(true);
const TONE_CHOICES = templates.TONES.map((tone) => ({ name: tone, value: tone }));

module.exports = {
  data: new SlashCommandBuilder()
    .setName('template')
    .setDescription('Reusable messages you can publish and update everywhere')
    .addSubcommand((sub) => sub.setName('create').setDescription('Write a new template')
      .addStringOption((o) => o.setName('name').setDescription('Short name, e.g. weekly-update').setRequired(true).setMaxLength(32))
      .addStringOption((o) => o.setName('tone').setDescription('Accent colour').addChoices(...TONE_CHOICES)))
    .addSubcommand((sub) => sub.setName('edit').setDescription('Change a template')
      .addStringOption(nameOption)
      .addStringOption((o) => o.setName('tone').setDescription('Accent colour').addChoices(...TONE_CHOICES)))
    .addSubcommand((sub) => sub.setName('preview').setDescription('See a template privately').addStringOption(nameOption))
    .addSubcommand((sub) => sub.setName('publish').setDescription('Post a template in a channel')
      .addStringOption(nameOption)
      .addChannelOption((o) => o.setName('channel').setDescription('Where to post it').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((sub) => sub.setName('update').setDescription('Refresh every published copy of a template').addStringOption(nameOption)
      .addBooleanOption((o) => o.setName('repost-deleted').setDescription('Post a fresh copy where the published message was deleted')))
    .addSubcommand((sub) => sub.setName('duplicate').setDescription('Copy a template under a new name')
      .addStringOption(nameOption)
      .addStringOption((o) => o.setName('new-name').setDescription('Name for the copy').setRequired(true).setMaxLength(32)))
    .addSubcommand((sub) => sub.setName('list').setDescription('All templates'))
    .addSubcommand((sub) => sub.setName('delete').setDescription('Delete a template (posted messages stay)').addStringOption(nameOption)),

  async autocomplete({ interaction }) {
    const typed = String(interaction.options.getFocused() || '').toLowerCase();
    await interaction.respond(templates.list(interaction.guildId).filter((row) => row.name.includes(typed)).slice(0, 25)
      .map((row) => ({ name: row.name, value: row.name })));
  },

  async execute({ interaction }) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const reply = (embed) => (interaction.deferred ? interaction.editReply({ embeds: [embed] }) : interaction.reply({ embeds: [embed], ephemeral: true }));

    if (sub === 'create' || sub === 'edit') {
      const name = templates.normaliseName(interaction.options.getString('name', true));
      const current = templates.get(guild.id, name);
      if (sub === 'create' && current) throw new UserError(`“${name}” already exists. Use \`/template edit\`.`);
      if (sub === 'edit' && !current) throw new UserError(`There is no template called “${name}”.`);
      const tone = interaction.options.getString('tone') || current?.tone || 'brand';
      return interaction.showModal(templates.modal(name, tone, current));
    }
    if (sub === 'preview') {
      const row = templates.require(guild.id, interaction.options.getString('name', true));
      const { body } = templates.render(row, guild);
      return interaction.reply(ui.message(body.components, { ephemeral: true }));
    }
    if (sub === 'publish') {
      await interaction.deferReply({ ephemeral: true });
      const channel = interaction.options.getChannel('channel', true);
      const message = await templates.publish(guild, interaction.options.getString('name', true), channel, interaction.user.id);
      return reply(embeds.success(`Posted in <#${channel.id}>: ${message.url}`));
    }
    if (sub === 'update') {
      await interaction.deferReply({ ephemeral: true });
      const repost = interaction.options.getBoolean('repost-deleted') === true;
      const results = await templates.refresh(guild, interaction.options.getString('name', true), interaction.user.id, { repost });
      const words = {
        UPDATED: 'updated', CURRENT: 'already current', REPUBLISHED: 'posted again (the old message was deleted)',
        MESSAGE_DELETED: 'message was deleted · run again with repost-deleted to post it again',
        DESTINATION_INVALID: 'channel is gone', ACCESS_DENIED: 'EREBUS lost access', FAILED_RETRYABLE: 'failed, try again',
      };
      return reply(embeds.info({
        section: 'Templates',
        title: 'Published copies',
        description: results.length ? results.map((row) => `<#${row.channelId}> · ${words[row.status] || row.status}${row.error ? ` · ${text.truncate(row.error, 80)}` : ''}`).join('\n') : 'This template has not been published yet.',
      }));
    }
    if (sub === 'duplicate') {
      const row = templates.duplicate(guild.id, interaction.options.getString('name', true), interaction.options.getString('new-name', true), interaction.user.id);
      return reply(embeds.success(`Template **${row.name}** was created as a copy. Edit it with \`/template edit name:${row.name}\`.`));
    }
    if (sub === 'list') {
      const rows = templates.list(guild.id);
      return reply(embeds.info({
        section: 'Templates',
        title: 'Message templates',
        description: rows.length ? rows.map((row) => `**${row.name}** · ${text.escape(text.truncate(row.title, 60))} · ${row.copies} published · edited ${text.relative(row.updated_at)}`).join('\n') : 'No templates yet. Create one with `/template create`.',
      }));
    }
    if (sub === 'delete') {
      const row = templates.remove(guild.id, interaction.options.getString('name', true), interaction.user.id);
      return reply(embeds.success(`Template **${row.name}** was deleted. Messages already posted were left as they are.`));
    }
    throw new UserError('Unknown template action.');
  },
};
