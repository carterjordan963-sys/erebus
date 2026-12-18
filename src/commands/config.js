'use strict';

const { SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const embeds = require('../services/embeds');
const panels = require('../services/panels');
const { respond } = require('../core/interactions');
const { settings, setSetting, clearSetting, staffRoles, canManageRole } = require('../services/permissions');
const { isRecognizedStaffRole } = require('../utils/rolePolicy');
const { guard } = require('./shared');

const CHANNEL_FEATURES = [
  ['clips', 'Clip submissions'],
  ['giveaways', 'Giveaway panel'],
  ['suggestions', 'Suggestions panel'],
  ['vouches', 'Public vouches'],
  ['partnerships', 'Partnership requests'],
  ['support', 'Support panel'],
  ['applications', 'Applications panel'],
  ['welcome', 'Welcome messages'],
  ['applicationReview', 'Application review'],
  ['vouchReview', 'Private vouch review'],
  ['ticketCategory', 'Ticket category'],
  ['ticketTranscripts', 'Ticket transcript archive'],
];

const LOG_KINDS = ['default', 'member.join', 'member.leave', 'member.roles', 'messages', 'moderation', 'moderation.ban', 'channels', 'roles', 'ticket', 'giveaway', 'security'];

function missingChannelPermissions(channel, botMember, feature) {
  const required = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];
  if (panels.definitions[feature] || ['clips', 'ticketTranscripts'].includes(feature)) {
    required.push(PermissionFlagsBits.AttachFiles);
  }
  if (['welcome', 'vouches', 'vouchReview', 'applicationReview', 'default', 'messages'].includes(feature)) {
    required.push(PermissionFlagsBits.EmbedLinks);
  }
  return required.filter((permission) => !botMember || !channel.permissionsFor(botMember)?.has(permission));
}

function permissionNames(values) {
  return values.map((permission) => Object.entries(PermissionFlagsBits).find(([, value]) => value === permission)?.[0] || 'required permission');
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('config')
    .setDescription('Configure EREBUS for this server')
    .addSubcommand((sub) => sub.setName('view').setDescription('Show the current configuration'))
    .addSubcommand((sub) =>
      sub
        .setName('channel')
        .setDescription('Set the channel for a feature')
        .addStringOption((option) =>
          option.setName('feature').setDescription('Which feature').setRequired(true).addChoices(...CHANNEL_FEATURES.map(([value, name]) => ({ name, value }))),
        )
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Where it belongs')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildCategory)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('staff')
        .setDescription('Toggle a trusted role; standard staff, support and moderator roles are detected automatically')
        .addRoleOption((option) => option.setName('role').setDescription('Role treated as staff').setRequired(true)),
    )
    .addSubcommand((sub) => sub.setName('staff-reset').setDescription('Reset to safe automatic staff-role detection'))
    .addSubcommand((sub) =>
      sub
        .setName('member-role')
        .setDescription('Configure the role EREBUS automatically gives members on join')
        .addStringOption((option) => option.setName('action').setDescription('View, set, or clear the join role').setRequired(true).addChoices(
          { name: 'View current role', value: 'view' },
          { name: 'Set join role', value: 'set' },
          { name: 'Clear join role', value: 'clear' },
        ))
        .addRoleOption((option) => option.setName('role').setDescription('Role automatically assigned to new members')),
    )
    .addSubcommand((sub) =>
      sub
        .setName('log')
        .setDescription('Send a log type to a channel')
        .addStringOption((option) =>
          option.setName('kind').setDescription('Which events').setRequired(true).addChoices(...LOG_KINDS.map((k) => ({ name: k, value: k }))),
        )
        .addChannelOption((option) => option.setName('channel').setDescription('Log channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)),
    ),
  async execute({ interaction, client }) {
    const sub = interaction.options.getSubcommand();
    guard(interaction, sub === 'view' ? 'staff' : 'admin');
    const guildId = interaction.guild.id;

    if (sub === 'view') {
      const current = settings(guildId);
      current['staff.roles'] = staffRoles(guildId, interaction.guild); // show effective permissions, not stale legacy entries
      const lines = Object.entries(current)
        .filter(([key]) => !['roles.verified', 'channels.roles'].includes(key) && (key.startsWith('channels.') || key.startsWith('roles.') || key.startsWith('logging.') || key === 'staff.roles'))
        .map(([key, value]) => {
          const mention = Array.isArray(value)
            ? value.map((id) => `<@&${id}>`).join(' ')
            : key.startsWith('roles.') || key === 'staff.roles'
              ? `<@&${value}>`
              : key.startsWith('channels.') || key.startsWith('logging.')
                ? `<#${value}>`
                : String(value);
          return `**${key}** — ${mention || '—'}`;
        });
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'CONFIG',
            title: 'CURRENT CONFIGURATION',
            description: lines.length ? lines.join('\n') : 'Nothing configured yet. Start with `/control → Channels`.',
          }),
        ],
      });
    }

    if (sub === 'channel') {
      const feature = interaction.options.getString('feature', true);
      const channel = interaction.options.getChannel('channel', true);
      if (feature === 'ticketCategory') {
        if (channel.type !== ChannelType.GuildCategory || channel.guildId !== guildId) {
          return respond(interaction, { embeds: [embeds.error('Tickets need a category channel from this server.')] });
        }
        if (!interaction.guild.members.me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
          return respond(interaction, { embeds: [embeds.error('I need Manage Channels to create private tickets under that category. The current setting was not changed.')] });
        }
      } else {
        if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) || channel.guildId !== guildId) {
          return respond(interaction, { embeds: [embeds.error('Choose a text or announcement channel from this server.')] });
        }
        const missing = missingChannelPermissions(channel, interaction.guild.members.me, feature);
        if (missing.length) {
          return respond(interaction, { embeds: [embeds.error(`I cannot use <#${channel.id}> for **${feature}** yet. Grant me **${permissionNames(missing).join(', ')}**. The previous setting was not changed.`)] });
        }
      }
      setSetting(guildId, `channels.${feature}`, channel.id);
      let extra = '';
      if (panels.definitions[feature]) {
        panels.bind(guildId, feature, channel.id);
        extra = ` Panel: ${panels.explain(await panels.syncOne(client, guildId, feature, { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }))}.`;
      }
      return respond(interaction, { embeds: [embeds.success(`**${feature}** now points at <#${channel.id}>.${extra}`)] });
    }

    if (sub === 'staff-reset') {
      clearSetting(guildId, 'staff.roles');
      clearSetting(guildId, 'staff.roles.excluded');
      setSetting(guildId, 'staff.roles.locked', false);
      const detected = staffRoles(guildId, interaction.guild);
      return respond(interaction, { embeds: [embeds.success(detected.length ? `Automatic staff detection is active for ${detected.map((id) => `<@&${id}>`).join(', ')}.` : 'Automatic staff detection is active. No recognised staff roles were found yet.', 'Staff access reset')] });
    }

    if (sub === 'staff') {
      const role = interaction.options.getRole('role', true);
      const configuredMemberRole = settings(guildId)['roles.member'];
      if (role.id === guildId || role.managed) {
        return respond(interaction, { embeds: [embeds.error('Choose a normal server role. @everyone and integration-managed roles cannot be staff roles.')] });
      }
      if (configuredMemberRole && role.id === String(configuredMemberRole)) {
        return respond(interaction, { embeds: [embeds.error('The automatic Member role is reserved for new-member access and cannot also be a staff role. Choose a separate staff role.')] });
      }
      const current = staffRoles(guildId, interaction.guild);
      const isStaff = current.includes(role.id);
      const explicit = settings(guildId)['staff.roles'];
      const next = Array.isArray(explicit) ? explicit.map(String) : [];
      const rawExcluded = settings(guildId)['staff.roles.excluded'];
      const excluded = new Set((Array.isArray(rawExcluded) ? rawExcluded : []).map(String));
      if (isStaff) {
        const remaining = next.filter((id) => id !== role.id);
        if (isRecognizedStaffRole(role)) excluded.add(role.id);
        setSetting(guildId, 'staff.roles', remaining);
        setSetting(guildId, 'staff.roles.excluded', [...excluded]);
      } else {
        next.push(role.id);
        excluded.delete(role.id);
        setSetting(guildId, 'staff.roles', [...new Set(next)]);
        setSetting(guildId, 'staff.roles.excluded', [...excluded]);
      }
      setSetting(guildId, 'staff.roles.locked', true);
      const verb = isStaff ? 'Removed' : 'Added';
      return respond(interaction, {
        embeds: [embeds.success(`${verb} **${role.name}** ${isStaff ? 'from' : 'to'} staff access. ${isStaff && isRecognizedStaffRole(role) ? 'Its automatic name-based access has also been excluded.' : ''}`)]
      });
    }

    if (sub === 'member-role') {
      const action = interaction.options.getString('action', true);
      if (action === 'view') {
        const roleId = settings(guildId)['roles.member'];
        const role = roleId ? interaction.guild.roles.cache.get(String(roleId)) : null;
        return respond(interaction, { embeds: [embeds.info({
          section: 'MEMBER ACCESS', title: 'AUTOMATIC MEMBER ROLE',
          description: role ? `New members automatically receive **${role.name}** when they join. Members cannot assign or remove this role themselves.` : 'No automatic Member role is configured. Set one with `/setup all → review the detected Member role`.',
        })] });
      }
      if (action === 'clear') {
        clearSetting(guildId, 'roles.member');
        return respond(interaction, { embeds: [embeds.success('Automatic Member role cleared. New members will not receive a configured join role until one is set.')] });
      }
      const role = interaction.options.getRole('role', true);
      if (!canManageRole(interaction.guild, role.id)) {
        return respond(interaction, { embeds: [embeds.error('Choose a normal role below EREBUS’s highest role. Managed roles, @everyone, and Administrator roles cannot be assigned automatically.')] });
      }
      if (staffRoles(guildId, interaction.guild).includes(role.id)) {
        return respond(interaction, { embeds: [embeds.error('That role is currently configured for staff access. Remove it from the staff role list first, then configure it as the automatic Member role.')] });
      }
      setSetting(guildId, 'roles.member', role.id);
      return respond(interaction, { embeds: [embeds.success(`New members will automatically receive **${role.name}** when they join. Existing members are not changed.`)] });
    }

    if (sub === 'log') {
      const kind = interaction.options.getString('kind', true);
      const channel = interaction.options.getChannel('channel', true);
      if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) || channel.guildId !== guildId) {
        return respond(interaction, { embeds: [embeds.error('Choose a text or announcement log channel from this server.')] });
      }
      const missing = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]
        .filter((permission) => !interaction.guild.members.me || !channel.permissionsFor(interaction.guild.members.me)?.has(permission));
      if (missing.length) {
        return respond(interaction, { embeds: [embeds.error(`I cannot send logs to <#${channel.id}> yet. Grant me **${permissionNames(missing).join(', ')}**. The previous log route was not changed.`)] });
      }
      setSetting(guildId, `logging.${kind}`, channel.id);
      return respond(interaction, { embeds: [embeds.success(`**${kind}** events now log to <#${channel.id}>.`)] });
    }

    return respond(interaction, { embeds: [embeds.warning('Unknown configuration option.')] });
  },
};
