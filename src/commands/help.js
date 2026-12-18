'use strict';

/**
 * /help lists only what the person asking can actually use, derived from the
 * same policy matrix that authorizes every command.
 */
const { SlashCommandBuilder } = require('discord.js');
const authz = require('../security/authz');
const policies = require('../security/policies');
const registry = require('../core/registry');
const embeds = require('../services/embeds');
const text = require('../ui/text');

const ORDER = ['everyone', 'staff', 'archive', 'senior', 'moderator', 'manager', 'admin', 'owner'];
const HEADINGS = {
  everyone: 'For everyone', staff: 'Staff', archive: 'Ticket archive', senior: 'Moderators and Staff Managers',
  moderator: 'Moderators', manager: 'Staff Managers', admin: 'Administrators', owner: 'Owners',
};

function allowed(member, guild, policy) {
  try {
    authz.authorizePolicy(member, guild, policy);
    return true;
  } catch {
    return false;
  }
}

/** { policyName: ['/cmd sub', ...] } for what this member may run. */
function catalogue(member, guild) {
  const groups = {};
  for (const command of registry.all().sort((a, b) => a.data.name.localeCompare(b.data.name))) {
    const json = command.data.toJSON();
    const paths = registry.subcommandPaths(json);
    for (const path of paths.length ? paths : ['']) {
      const policy = policies.forCommand(json.name, path) || 'owner';
      if (!allowed(member, guild, policy)) continue;
      const group = policy === 'member' || policy === 'user' ? 'everyone' : policy;
      (groups[group] ||= []).push(`/${json.name}${path ? ` ${path}` : ''}`);
    }
  }
  return groups;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('help')
    .setDescription('What EREBUS can do for you here'),
  async execute({ interaction }) {
    const guild = interaction.guild;
    const me = authz.resolve(interaction.member, guild);
    const groups = catalogue(interaction.member, guild);
    const fields = [
      { name: 'Get support', value: 'Open a private ticket from the support panel. Inside your ticket, `/ticket close-request` asks staff to close it.' },
      { name: 'Member access', value: 'Member access is assigned automatically when you join; there is nothing to claim.' },
    ];
    for (const group of ORDER) {
      if (!groups[group]?.length) continue;
      fields.push({ name: HEADINGS[group], value: text.truncate(groups[group].map((entry) => `\`${entry}\``).join(' · '), 1024) });
    }
    if (me.value >= authz.TIERS.admin) fields.push({ name: 'Control center', value: '`/control` opens every setting and status page in one place.' });
    return interaction.reply({
      embeds: [embeds.info({
        section: 'Guide',
        title: 'EREBUS commands',
        description: `You have the **${me.label}** tier here (${authz.describeSource(me)}). Only commands you can use are listed.`,
        fields,
      })],
      ephemeral: true,
    });
  },
};
