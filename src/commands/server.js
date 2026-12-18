'use strict';

const { SlashCommandBuilder } = require('discord.js');
const embeds = require('../services/embeds');
const panels = require('../services/panels');
const moderation = require('../systems/moderation');
const tickets = require('../systems/tickets');
const ui = require('../services/components');
const serverAudit = require('../services/serverAudit');
const { respond } = require('../core/interactions');
const { setting, settings, staffRoles } = require('../services/permissions');
const { guard } = require('./shared');

function auditOptions(guild) {
  const current = settings(guild.id);
  const enabled = {};
  for (const [key, value] of Object.entries(current)) {
    if (key.startsWith('modules.')) enabled[key.slice('modules.'.length)] = value !== false;
  }
  return serverAudit.auditGuild(guild, {
    config: current,
    enabled,
    // Only explicitly configured panel features are audited; unused optional panels are not treated as setup failures.
    panelKeys: panels.keys().filter((key) => {
      const row = panels.row(guild.id, key);
      return Boolean(setting(guild.id, `channels.${key}`, null) || (row && row.active));
    }),
  });
}

function auditMessage(guild) {
  const audit = auditOptions(guild);
  const dangerous = audit.roles.dangerous.slice(0, 12);
  const missing = audit.botPermissions.available ? audit.botPermissions.missing : ['Bot guild member unavailable'];
  const duplicateRoles = audit.roles.duplicates.slice(0, 5).map((item) => `**${item.name}** · ${item.ids.length} roles`);
  const duplicateChannels = audit.channels.duplicates.slice(0, 5).map((item) => `**${item.name}** · ${item.ids.length} channels`);
  const recommendations = audit.recommendations.slice(0, 12).map((item) => `• ${item.message}`);
  return ui.message([
    ui.card({
      eyebrow: 'EREBUS / SERVER AUDIT',
      title: 'Server structure review',
      description: 'A read-only snapshot of the current server structure, role permissions, bot access and EREBUS configuration. Nothing is created, deleted, renamed or modified.',
      sections: [
        { title: 'Structure', body: `**${audit.channels.total}** channels · **${audit.roles.total}** roles\n**${audit.roles.dangerous.length}** roles with checked sensitive permissions\n**${audit.botPermissions.available ? missing.length : 'Unknown'}** missing or unresolved bot permissions` },
        { title: 'Sensitive roles', body: dangerous.length ? dangerous.map((role) => `**${role.name}** · ${role.permissions.join(', ')}`).join('\n') : 'No custom role with the audited high-impact permissions was found.' },
        { title: 'Bot permission gaps', body: missing.length ? missing.join(', ') : 'All permissions in the audit set are present.' },
        { title: 'Configuration recommendations', body: recommendations.length ? recommendations.join('\n') : 'No missing bindings or essential role recommendations detected.' },
        { title: 'Duplicate names', body: [
          duplicateRoles.length ? `**Roles**\n${duplicateRoles.join('\n')}` : '**Roles:** no duplicate names detected.',
          duplicateChannels.length ? `**Channels**\n${duplicateChannels.join('\n')}` : '**Channels:** no duplicate names detected.',
        ].join('\n\n') },
      ],
      footer: 'READ-ONLY AUDIT · NO SERVER CHANGES APPLIED',
      accent: audit.roles.dangerous.length || missing.length ? ui.COLORS.amber : ui.COLORS.bone,
    }),
  ], { ephemeral: true });
}

function permissionMessage(guild) {
  const matrix = serverAudit.permissionMatrix(guild, staffRoles(guild.id, guild));
  const highRisk = matrix.roles.filter((role) => role.permissions.length).slice(0, 18);
  return ui.message([
    ui.card({
      eyebrow: 'EREBUS / ACCESS CONTROL',
      title: 'Permission matrix',
      description: 'Current role-level high-impact permissions. EREBUS command authorization additionally checks the member’s configured staff role or native Discord Administrator permission at execution time.',
      sections: [
        { title: 'EREBUS access levels', body: matrix.levels.map((item) => `**${item.level}** · ${item.grant}`).join('\n') },
        { title: 'Roles with elevated permissions', body: highRisk.length ? highRisk.map((role) => `**${role.name}** · ${role.permissions.join(', ')}`).join('\n') : 'No custom role has the checked elevated permissions.' },
        { title: 'Configured staff roles', body: staffRoles(guild.id, guild).length ? staffRoles(guild.id, guild).map((id) => guild.roles.cache.has(id) ? `<@&${id}>` : `Missing role: ${id}`).join(', ') : 'No staff roles configured.' },
      ],
      footer: 'AUDIT ONLY · CHANGE ROLES IN DISCORD AFTER REVIEW',
    }),
  ], { ephemeral: true });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('server')
    .setDescription('Server overview, structure and permission audits')
    .addSubcommand((sub) => sub.setName('info').setDescription('Counts and system status'))
    .addSubcommand((sub) => sub.setName('audit').setDescription('Inspect server structure, configuration and missing permissions'))
    .addSubcommand((sub) => sub.setName('permissions').setDescription('Review role permission exposure and EREBUS access levels'))
    .addSubcommand((sub) => sub.setName('cases').setDescription('Recent moderation cases')),
  async execute({ interaction }) {
    guard(interaction, 'admin');
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;

    if (sub === 'info') {
      const counts = tickets.stats(guild.id);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'SERVER',
            title: guild.name,
            thumbnail: guild.iconURL({ size: 128 }) || undefined,
            fields: [
              { name: 'Members', value: String(guild.memberCount), inline: true },
              { name: 'Channels', value: String(guild.channels.cache.size), inline: true },
              { name: 'Roles', value: String(guild.roles.cache.size), inline: true },
              { name: 'Open tickets', value: String(counts.open), inline: true },
              { name: 'Closed tickets', value: String(counts.closed), inline: true },
              { name: 'Staff roles', value: staffRoles(guild.id, guild).length ? staffRoles(guild.id, guild).map((id) => `<@&${id}>`).join(' ') : 'None set', inline: true },
            ],
          }),
        ],
      });
    }

    if (sub === 'cases') {
      const rows = moderation.recent(guild.id, 8);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'MODERATION',
            title: 'Recent cases',
            description: rows.length
              ? rows.map((row) => `**#${row.case_no}** ${row.kind} — <@${row.user_id}> by <@${row.moderator_id}>`).join('\n')
              : 'No cases recorded.',
          }),
        ],
      });
    }

    if (sub === 'permissions') return interaction.reply(permissionMessage(guild));
    return interaction.reply(auditMessage(guild));
  },
};
