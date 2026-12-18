'use strict';

const { SlashCommandBuilder } = require('discord.js');
const diagnostics = require('../systems/diagnostics');
const authz = require('../security/authz');
const audit = require('../services/audit');
const layouts = require('../ui/layouts');
const ui = require('../ui/components');
const text = require('../ui/text');

const TITLES = {
  overview: 'Diagnostics', commands: 'Command registration', jobs: 'Background jobs',
  events: 'Event handlers', errors: 'Recent warnings and errors', database: 'Database',
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('diagnostics')
    .setDescription('Health of this EREBUS process')
    .addSubcommand((sub) => sub.setName('overview').setDescription('Everything at a glance'))
    .addSubcommand((sub) => sub.setName('commands').setDescription('Command registration and access policies'))
    .addSubcommand((sub) => sub.setName('jobs').setDescription('Scheduler and failed jobs'))
    .addSubcommand((sub) => sub.setName('events').setDescription('Gateway event handlers'))
    .addSubcommand((sub) => sub.setName('errors').setDescription('Recent warnings and errors with reference IDs'))
    .addSubcommand((sub) => sub.setName('database').setDescription('Run a database integrity check now')),

  async execute({ interaction, client }) {
    const detail = interaction.options.getSubcommand(false) || 'overview';
    const actor = authz.resolve(interaction.member, interaction.guild);
    await interaction.deferReply({ ephemeral: true });
    const sections = diagnostics.sections({ client, guild: interaction.guild, botOwner: actor.botOwner, detail });
    if (detail === 'database') {
      const check = diagnostics.checkDatabase();
      audit.record({ guildId: interaction.guildId, kind: 'diagnostics.database-check', actorId: interaction.user.id, detail: { ok: check.ok, ms: check.ms } });
      sections.unshift({ title: 'Integrity check just now', body: check.ok
        ? `Passed in ${check.ms} ms · ${text.plural(check.tables, 'table')} · ${text.plural(check.rows, 'row')}`
        : `Problems found: ${text.truncate(check.result, 500)}` });
    }
    return interaction.editReply(ui.message([layouts.card({
      eyebrow: 'Diagnostics', title: TITLES[detail], sections, footer: 'Values are read from the running process and database',
    })]));
  },
};
