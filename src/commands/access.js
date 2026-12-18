'use strict';

const { SlashCommandBuilder } = require('discord.js');
const authz = require('../security/authz');
const policies = require('../security/policies');
const registry = require('../core/registry');
const settings = require('../core/settings');
const audit = require('../services/audit');
const embeds = require('../services/embeds');
const text = require('../ui/text');
const { UserError } = require('../core/errors');
const { canEditTier } = require('../systems/control');

const TIER_CHOICES = ['owner', 'admin', 'manager', 'moderator', 'staff'].map((tier) => ({ name: authz.LABELS[tier], value: tier }));

function currentTierOf(guildId, roleId) {
  return Object.entries(authz.ROLE_KEYS).find(([, key]) => settings.list(guildId, key).includes(String(roleId)))?.[0] || null;
}

/** How many command actions this member can use, by checking the policy matrix. */
function reach(member, guild) {
  let usable = 0;
  let total = 0;
  for (const command of registry.all()) {
    const json = command.data.toJSON();
    const paths = registry.subcommandPaths(json);
    for (const path of paths.length ? paths : ['']) {
      total += 1;
      try {
        authz.authorizePolicy(member, guild, policies.forCommand(json.name, path));
        usable += 1;
      } catch {
        // not available to this member
      }
    }
  }
  return { usable, total };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('access')
    .setDescription('See and change who can use EREBUS')
    .addSubcommand((sub) => sub.setName('explain').setDescription('Show a member’s access tier and why')
      .addUserOption((o) => o.setName('member').setDescription('Default: you')))
    .addSubcommand((sub) => sub.setName('list').setDescription('Show which roles hold each tier'))
    .addSubcommand((sub) => sub.setName('map').setDescription('Give a role an access tier')
      .addRoleOption((o) => o.setName('role').setDescription('Role').setRequired(true))
      .addStringOption((o) => o.setName('tier').setDescription('Tier').setRequired(true).addChoices(...TIER_CHOICES)))
    .addSubcommand((sub) => sub.setName('unmap').setDescription('Remove a role’s access tier')
      .addRoleOption((o) => o.setName('role').setDescription('Role').setRequired(true))),

  async execute({ interaction }) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const reply = (embed) => interaction.reply({ embeds: [embed], ephemeral: true });

    if (sub === 'explain') {
      const user = interaction.options.getUser('member') || interaction.user;
      const target = await guild.members.fetch(user.id).catch(() => null);
      if (!target) throw new UserError('That person is not in this server.');
      const result = authz.resolve(target, guild);
      const { usable, total } = reach(target, guild);
      return reply(embeds.info({
        section: 'Access',
        title: `${text.escape(user.username)}: ${result.label}`,
        fields: [
          { name: 'Tier', value: result.label, inline: true },
          { name: 'Because of', value: authz.describeSource(result), inline: true },
          { name: 'Can use', value: `${usable} of ${total} command actions`, inline: true },
          ...(result.discordAdministrator && result.value < authz.TIERS.admin
            ? [{ name: 'Note', value: 'They have Discord’s Administrator permission, but that grants no EREBUS tier on its own. Map one of their roles if they should manage EREBUS.' }]
            : []),
          ...(authz.canReadTicketArchive(target, guild) ? [{ name: 'Ticket archive', value: 'Can read transcripts.' }] : []),
        ],
      }));
    }

    if (sub === 'list') {
      const map = authz.mapping(guild.id);
      return reply(embeds.info({
        section: 'Access',
        title: 'Access tiers',
        description: ['owner', 'admin', 'manager', 'moderator', 'staff']
          .map((tier) => `**${authz.LABELS[tier]}** · ${map[tier].length ? map[tier].map((id) => `<@&${id}>`).join(', ') : 'none'}`).join('\n'),
        footerNote: 'The server owner and bot owners always have the Owner tier',
      }));
    }

    const role = interaction.options.getRole('role', true);
    const actor = authz.resolve(interaction.member, guild);
    if (role.id === guild.id || role.managed) throw new UserError('Choose an ordinary role (not @everyone or an integration role).');
    if (String(settings.get(guild.id, 'roles.member', '') || '') === role.id) throw new UserError('The automatic Member role cannot hold an access tier.');
    const from = currentTierOf(guild.id, role.id);
    if (from && !canEditTier(actor, from)) throw new UserError(`<@&${role.id}> has the ${authz.LABELS[from]} tier, which you cannot change.`);

    if (sub === 'map') {
      const tier = authz.tierKey(interaction.options.getString('tier', true));
      if (!canEditTier(actor, tier)) {
        throw new UserError(tier === 'owner' ? 'Only the server owner (or a bot owner) can change the Owner tier.' : 'You can only change tiers below your own.');
      }
      if (from === tier) throw new UserError(`<@&${role.id}> already has the ${authz.LABELS[tier]} tier.`);
      authz.assignRole(guild.id, role.id, tier);
      audit.record({ guildId: guild.id, kind: 'authz.tier-roles-changed', actorId: interaction.user.id, targetId: role.id, detail: { tier, from } });
      return reply(embeds.success(`<@&${role.id}> now has the ${authz.LABELS[tier]} tier${from ? ` (was ${authz.LABELS[from]})` : ''}.`));
    }
    if (sub === 'unmap') {
      if (!from) throw new UserError(`<@&${role.id}> has no access tier.`);
      authz.assignRole(guild.id, role.id, null);
      audit.record({ guildId: guild.id, kind: 'authz.tier-roles-changed', actorId: interaction.user.id, targetId: role.id, detail: { tier: null, from } });
      return reply(embeds.success(`<@&${role.id}> no longer has the ${authz.LABELS[from]} tier.`));
    }
    throw new UserError('Unknown access action.');
  },
};
