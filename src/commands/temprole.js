'use strict';

const { SlashCommandBuilder } = require('discord.js');
const tempRoles = require('../systems/tempRoles');
const embeds = require('../services/embeds');
const text = require('../ui/text');
const { parseDuration, formatDuration } = require('../utils/format');
const { member } = require('./shared');
const { UserError } = require('../core/errors');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('temprole')
    .setDescription('Roles that EREBUS removes automatically')
    .addSubcommand((sub) => sub.setName('add').setDescription('Give a role for a while (again to extend)')
      .addUserOption((o) => o.setName('member').setDescription('Who').setRequired(true))
      .addRoleOption((o) => o.setName('role').setDescription('Which role').setRequired(true))
      .addStringOption((o) => o.setName('duration').setDescription('e.g. 2h, 7d (10m to 365d)').setRequired(true).setMaxLength(10))
      .addStringOption((o) => o.setName('reason').setDescription('Why').setMaxLength(200)))
    .addSubcommand((sub) => sub.setName('remove').setDescription('Take a temporary role away now')
      .addUserOption((o) => o.setName('member').setDescription('Who').setRequired(true))
      .addRoleOption((o) => o.setName('role').setDescription('Which role').setRequired(true)))
    .addSubcommand((sub) => sub.setName('list').setDescription('Temporary roles that are still active')
      .addUserOption((o) => o.setName('member').setDescription('Only this member'))),

  async execute({ interaction }) {
    const sub = interaction.options.getSubcommand();
    const reply = (embed) => (interaction.deferred ? interaction.editReply({ embeds: [embed] }) : interaction.reply({ embeds: [embed], ephemeral: true }));

    if (sub === 'list') {
      const user = interaction.options.getUser('member');
      const rows = tempRoles.active(interaction.guildId, user?.id || null);
      return reply(embeds.info({
        section: 'Roles',
        title: user ? `Temporary roles: ${text.escape(user.username)}` : 'Temporary roles',
        description: rows.length ? rows.map((row) => `<@${row.user_id}> · <@&${row.role_id}> · ends ${text.relative(row.expires_at)}${row.reason ? ` · ${text.escape(text.truncate(row.reason, 60))}` : ''}`).join('\n') : 'None active.',
      }));
    }

    const target = await member(interaction);
    const role = interaction.options.getRole('role', true);
    await interaction.deferReply({ ephemeral: true });
    if (sub === 'add') {
      const durationMs = parseDuration(interaction.options.getString('duration', true));
      if (!durationMs) throw new UserError('Use a duration like `2h` or `7d`.');
      const result = await tempRoles.grant(interaction, { member: target, role, durationMs, reason: interaction.options.getString('reason') || '' });
      return reply(embeds.success(`${text.escape(target.user.tag)} ${result.extended ? 'keeps' : 'has'} <@&${role.id}> until ${text.timestamp(result.expiresAt)} (${formatDuration(durationMs)}).`));
    }
    if (sub === 'remove') {
      await tempRoles.revoke(interaction, { member: target, role });
      return reply(embeds.success(`<@&${role.id}> was taken from ${text.escape(target.user.tag)}.`));
    }
    throw new UserError('Unknown temporary role action.');
  },
};
