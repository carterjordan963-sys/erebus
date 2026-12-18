'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const security = require('../systems/security');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');
const { setSetting, canManageRole, UserError } = require('../services/permissions');
const authz = require('../security/authz');
const audit = require('../services/audit');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('security')
    .setDescription('Anti-raid, anti-nuke and emergency lockdown')
    .addSubcommand((sub) => sub.setName('status').setDescription('Show the current protection state'))
    .addSubcommand((sub) => sub.setName('incidents').setDescription('Show the latest security incidents'))
    .addSubcommand((sub) =>
      sub
        .setName('config')
        .setDescription('Change protection thresholds')
        .addBooleanOption((option) => option.setName('antiraid').setDescription('Watch join bursts'))
        .addIntegerOption((option) => option.setName('raid_threshold').setDescription('Joins that count as a raid').setMinValue(3).setMaxValue(100))
        .addIntegerOption((option) => option.setName('raid_window').setDescription('Raid window in seconds').setMinValue(5).setMaxValue(600))
        .addStringOption((option) =>
          option
            .setName('raid_action')
            .setDescription('What to do when a raid is detected')
            .addChoices({ name: 'Alert staff only', value: 'alert' }, { name: 'Quarantine the newest joins', value: 'quarantine' }),
        )
        .addBooleanOption((option) => option.setName('antinuke').setDescription('Watch destructive administrator actions'))
        .addIntegerOption((option) => option.setName('nuke_threshold').setDescription('Destructive actions before containment').setMinValue(2).setMaxValue(50))
        .addIntegerOption((option) => option.setName('nuke_window').setDescription('Anti-nuke window in seconds').setMinValue(5).setMaxValue(600))
        .addRoleOption((option) => option.setName('quarantine_role').setDescription('Role applied to contained accounts'))
        .addStringOption((option) => option.setName('panic_tier').setDescription('Lowest tier allowed to confirm panic mode and recovery')
          .addChoices({ name: 'Administrator', value: 'admin' }, { name: 'Owner only', value: 'owner' })),
    )
    .addSubcommand((sub) => sub.setName('panic').setDescription('Preview and confirm an emergency lockdown of public channels'))
    .addSubcommand((sub) => sub.setName('recover').setDescription('Preview and confirm ending the lockdown'))
    .addSubcommand((sub) => sub.setName('trust-add').setDescription('Exempt an account from anti-nuke containment (owners only)')
      .addUserOption((option) => option.setName('member').setDescription('Account to trust').setRequired(true))
      .addStringOption((option) => option.setName('note').setDescription('Why this account is trusted').setMaxLength(200)))
    .addSubcommand((sub) => sub.setName('trust-remove').setDescription('Remove an account from the trusted list (owners only)')
      .addUserOption((option) => option.setName('member').setDescription('Account to remove').setRequired(true)))
    .addSubcommand((sub) => sub.setName('trust-list').setDescription('Show accounts exempt from anti-nuke containment')),
  async execute({ interaction }) {
    guard(interaction);
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;

    if (sub === 'trust-add') {
      authz.requirePrincipalOwner(interaction.member, guild, 'Only the server owner can add trusted accounts.');
      const user = interaction.options.getUser('member', true);
      if (user.bot && user.id !== interaction.client.user.id) throw new UserError('Bots cannot be trusted accounts. Remove their dangerous permissions instead.');
      security.trust(guild.id, user.id, interaction.user.id, interaction.options.getString('note'));
      audit.record({ guildId: guild.id, kind: 'security.trust.add', actorId: interaction.user.id, targetId: user.id });
      return respond(interaction, { embeds: [embeds.success(`<@${user.id}> is now exempt from anti-nuke containment. Their actions are still logged.`, 'Trusted account added')] });
    }
    if (sub === 'trust-remove') {
      authz.requirePrincipalOwner(interaction.member, guild, 'Only the server owner can remove trusted accounts.');
      const user = interaction.options.getUser('member', true);
      const removed = security.untrust(guild.id, user.id);
      if (removed) audit.record({ guildId: guild.id, kind: 'security.trust.remove', actorId: interaction.user.id, targetId: user.id });
      return respond(interaction, { embeds: [removed
        ? embeds.success(`<@${user.id}> is no longer exempt from anti-nuke containment.`, 'Trusted account removed')
        : embeds.warning(`<@${user.id}> was not on the trusted list.`, 'Nothing to remove')] });
    }
    if (sub === 'trust-list') {
      const rows = security.trustedUsers(guild.id);
      return respond(interaction, { embeds: [embeds.info({
        section: 'Security',
        title: 'Trusted accounts',
        description: [
          'Always exempt: EREBUS itself, bot owners and the server owner.',
          rows.length
            ? rows.map((row) => `<@${row.user_id}> — added by <@${row.added_by}> <t:${Math.floor(row.created_at / 1000)}:R>${row.note ? ` · ${row.note}` : ''}`).join('\n')
            : 'No additional accounts are trusted.',
        ].join('\n\n'),
      })] });
    }

    if (sub === 'status') return respond(interaction, { embeds: [security.statusEmbed(guild.id)] });

    if (sub === 'incidents') {
      const rows = security.recentIncidents(guild.id, 10);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'Security',
            title: 'Incident history',
            description: rows.length
              ? rows
                  .map(
                    (row) =>
                      `**${row.kind}** • <t:${Math.floor(row.created_at / 1000)}:R> • ${row.severity}${row.actor_id ? ` • <@${row.actor_id}>` : ''}`,
                  )
                  .join('\n')
              : 'No incidents have been recorded.',
          }),
        ],
      });
    }

    if (sub === 'panic') return respond(interaction, security.previewPanic(interaction));
    if (sub === 'recover') return respond(interaction, security.previewRecover(interaction));

    const patch = {};
    const antiraid = interaction.options.getBoolean('antiraid');
    const raidThreshold = interaction.options.getInteger('raid_threshold');
    const raidWindow = interaction.options.getInteger('raid_window');
    const raidAction = interaction.options.getString('raid_action');
    const antinuke = interaction.options.getBoolean('antinuke');
    const nukeThreshold = interaction.options.getInteger('nuke_threshold');
    const nukeWindow = interaction.options.getInteger('nuke_window');
    const quarantineRole = interaction.options.getRole('quarantine_role');
    const panicTier = interaction.options.getString('panic_tier');
    if (panicTier) {
      authz.requirePrincipalOwner(interaction.member, guild, 'Only the server owner can change who may confirm panic mode.');
      setSetting(guild.id, 'security.panic.tier', panicTier);
    }

    if (antiraid !== null) patch.antiraid = antiraid ? 1 : 0;
    if (raidThreshold !== null) patch.raid_threshold = raidThreshold;
    if (raidWindow !== null) patch.raid_window_ms = raidWindow * 1000;
    if (raidAction) patch.raid_action = raidAction;
    if (antinuke !== null) patch.antinuke = antinuke ? 1 : 0;
    if (nukeThreshold !== null) patch.nuke_threshold = nukeThreshold;
    if (nukeWindow !== null) patch.nuke_window_ms = nukeWindow * 1000;
    if (quarantineRole) {
      if (!canManageRole(guild, quarantineRole.id)) {
        throw new UserError('Choose a normal quarantine role below EREBUS’s highest role. Managed roles, @everyone, Administrator roles and higher roles cannot be used.');
      }
      const unsafe = quarantineRole.permissions.any([
        PermissionFlagsBits.Administrator,
        PermissionFlagsBits.ManageGuild,
        PermissionFlagsBits.ManageRoles,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageWebhooks,
        PermissionFlagsBits.BanMembers,
        PermissionFlagsBits.KickMembers,
        PermissionFlagsBits.ModerateMembers,
      ]);
      if (unsafe) throw new UserError('The quarantine role must not carry administrative or moderation permissions.');
      patch.quarantine_role = quarantineRole.id;
    }

    if (!Object.keys(patch).length && !panicTier) {
      return respond(interaction, { embeds: [security.statusEmbed(guild.id)] });
    }

    const next = security.save(guild.id, patch);
    if (quarantineRole) setSetting(guild.id, 'roles.quarantine', quarantineRole.id);
    return respond(interaction, {
      embeds: [
        embeds.success(
          `Protection updated. Raid threshold **${next.raid_threshold}** joins in **${Math.round(next.raid_window_ms / 1000)}s**, nuke threshold **${next.nuke_threshold}** actions in **${Math.round(next.nuke_window_ms / 1000)}s**.`,
          'Security saved',
        ),
      ],
    });
  },
};
