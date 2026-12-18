'use strict';

const { SlashCommandBuilder } = require('discord.js');
const applications = require('../systems/applications');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');
const { canManageRole, setSetting, setting, UserError } = require('../services/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('application')
    .setDescription('Review applications')
    .addSubcommand((sub) => sub.setName('pending').setDescription('Applications waiting for review'))
    .addSubcommand((sub) => sub.setName('set-role').setDescription('Assign a follow-up role after approval').addStringOption((option) => option.setName('kind').setDescription('Application type').setRequired(true).addChoices({ name: 'Staff', value: 'staff' }, { name: 'Partnership', value: 'partnership' }, { name: 'Creator', value: 'creator' })).addRoleOption((option) => option.setName('role').setDescription('Role to assign after approval').setRequired(true)))
    .addSubcommand((sub) => sub.setName('roles').setDescription('Show configured approval roles')),
  async execute({ interaction }) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'set-role') {
      guard(interaction, 'admin');
      const kind = interaction.options.getString('kind', true);
      const role = interaction.options.getRole('role', true);
      if (!canManageRole(interaction.guild, role.id)) throw new UserError('Choose a normal role below the bot role. Administrator, managed and @everyone roles cannot be assigned automatically.');
      setSetting(interaction.guild.id, `application.role.${kind}`, role.id);
      return respond(interaction, { embeds: [embeds.success(`Approved ${kind} applications will now receive **${role.name}** when the applicant is still in the server.`, 'Approval role saved')], ephemeral: true });
    }
    if (sub === 'roles') {
      guard(interaction, 'admin');
      const lines = ['staff', 'partnership', 'creator'].map((kind) => { const id = setting(interaction.guild.id, `application.role.${kind}`, null); return `**${applications.LABELS[kind]}:** ${id ? `<@&${id}>` : 'No automatic role'};`; });
      return respond(interaction, { embeds: [embeds.info({ section: 'APPLICATION SETTINGS', title: 'APPROVAL ROLES', description: lines.join('\n') })], ephemeral: true });
    }
    guard(interaction, 'staff');
    const rows = applications.pending(interaction.guild.id);
    return respond(interaction, {
      embeds: [
        embeds.info({
          section: 'APPLICATIONS',
          title: 'AWAITING REVIEW',
          description: rows.length
            ? rows
                .map(
                  (row) =>
                    `**#${row.id}** ${applications.LABELS[row.kind] || row.kind} — <@${row.user_id}> • <t:${Math.floor(row.created_at / 1000)}:R>`,
                )
                .join('\n')
            : 'Nothing waiting.',
        }),
      ],
    });
  },
};
