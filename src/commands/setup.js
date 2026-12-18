'use strict';

const { AttachmentBuilder, ChannelType, SlashCommandBuilder } = require('discord.js');
const setup = require('../systems/setup');
const { guard } = require('./shared');
const ui = require('../services/components');
const { respond } = require('../core/interactions');
const staffAccess = require('../services/staffAccess');
const { setting, setSetting, clearSetting, staffRoles, UserError } = require('../services/permissions');
const embeds = require('../services/embeds');
const tickets = require('../systems/tickets');
const audit = require('../services/audit');
const { transaction } = require('../db/connection');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Review and configure EREBUS using your existing server structure')
    .setDefaultMemberPermissions(0)
    .addSubcommand((sub) => sub.setName('all').setDescription('Audit your server and prepare a complete, safe configuration preview'))
    .addSubcommand((sub) => sub.setName('status').setDescription('Show whether the main EREBUS systems are configured'))
    .addSubcommand((sub) => sub.setName('audit').setDescription('Review the latest setup run, completed actions and any interrupted step'))
    .addSubcommand((sub) => sub.setName('access').setDescription('Review a member’s effective staff permissions and preview repairs')
      .addUserOption((option) => option.setName('member').setDescription('Member whose access to check').setRequired(true)))
    .addSubcommand((sub) => sub.setName('access-map').setDescription('Bind a staff access destination by channel ID')
      .addStringOption((option) => option.setName('purpose').setDescription('Purpose of this destination').setRequired(true)
        .addChoices(...Object.entries(staffAccess.BINDINGS).map(([value, { label: name }]) => ({ value, name }))))
      .addChannelOption((option) => option.setName('channel').setDescription('Existing channel or category').setRequired(true)))
    .addSubcommand((sub) => sub.setName('archive-access').setDescription('Authorize an existing role or individual member to read ticket archives')
      .addBooleanOption((option) => option.setName('enabled').setDescription('Allow archive access').setRequired(true))
      .addRoleOption((option) => option.setName('role').setDescription('Existing archive reader role'))
      .addUserOption((option) => option.setName('member').setDescription('Existing member with a direct archive-channel override')))
    .addSubcommand((sub) => sub.setName('ticket-route').setDescription('Bind a ticket queue to an existing category')
      .addStringOption((option) => option.setName('queue').setDescription('Support queue').setRequired(true)
        .addChoices(...Object.entries(tickets.LABELS).map(([value, name]) => ({ value, name }))))
      .addChannelOption((option) => option.setName('category').setDescription('Existing category for this queue')
        .addChannelTypes(ChannelType.GuildCategory).setRequired(true)))
    .addSubcommand((sub) => sub.setName('ticket-policy').setDescription('Review or configure ticket request and reviewer access')
      .addStringOption((option) => option.setName('queue').setDescription('Support queue').setRequired(true)
        .addChoices(...Object.entries(tickets.LABELS).map(([value, name]) => ({ value, name }))))
      .addRoleOption((option) => option.setName('reviewer').setDescription('Staff role to add to or remove from the explicit reviewer list'))
      .addBooleanOption((option) => option.setName('allowed').setDescription('Allow the reviewer role. The explicit list overrides defaults'))
      .addBooleanOption((option) => option.setName('defaults').setDescription('Restore the default reviewer roles for this queue'))
      .addBooleanOption((option) => option.setName('participants').setDescription('Let invited participants request closure'))),

  async execute({ interaction }) {
    guard(interaction, 'admin');
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'audit') return respond(interaction, setup.auditMessage(interaction.guildId));
    if (subcommand === 'access') return staffAccess.preview(interaction, interaction.options.getUser('member', true).id);
    if (subcommand === 'access-map') {
      staffAccess.requireOwner(interaction);
      const purpose = interaction.options.getString('purpose', true);
      const destination = interaction.options.getChannel('channel', true);
      const binding = staffAccess.BINDINGS[purpose];
      if (!binding || destination.guildId !== interaction.guildId || !binding.types.includes(destination.type)) {
        throw new UserError('Choose an existing channel or category that matches this purpose.');
      }
      setSetting(interaction.guildId, `staff.access.${purpose}`, String(destination.id));
      return respond(interaction, { embeds: [embeds.success(
        `${binding.label} is mapped to <#${destination.id}>. Use \`/setup access\` to review permissions.`, 'Staff access mapping saved',
      )] });
    }
    if (subcommand === 'archive-access') {
      staffAccess.requireOwner(interaction);
      const role = interaction.options.getRole('role');
      const user = interaction.options.getUser('member');
      if (Boolean(role) === Boolean(user)) throw new UserError('Choose exactly one existing role or member.');
      const enabled = interaction.options.getBoolean('enabled', true);
      if (role) {
        const memberRole = setting(interaction.guildId, 'roles.member');
        if (role.id === interaction.guildId || role.id === memberRole || role.managed) {
          throw new UserError('Choose a separate, unmanaged role for the private archive.');
        }
        const saved = setting(interaction.guildId, 'ticket.archiveRoles', []);
        const roles = new Set(Array.isArray(saved) ? saved.map(String) : []);
        if (enabled) roles.add(role.id);
        else roles.delete(role.id);
        setSetting(interaction.guildId, 'ticket.archiveRoles', [...roles]);
      } else {
        const member = await interaction.guild.members.fetch(user.id).catch(() => null);
        if (!member || member.user.bot) throw new UserError('Choose a current human member of this server.');
        const saved = setting(interaction.guildId, 'ticket.archiveMembers', []);
        const members = new Set(Array.isArray(saved) ? saved.map(String) : []);
        if (enabled) members.add(member.id);
        else members.delete(member.id);
        setSetting(interaction.guildId, 'ticket.archiveMembers', [...members]);
      }
      const subject = role ? `Role ${role.name}` : `Member ${user.username}`;
      const scope = role
        ? `This only changes EREBUS's archive-reader allowlist; it does not edit Discord channel permissions.`
        : `This only changes EREBUS's archive-reader allowlist; it does not edit Discord channel permissions. An allowed member can read all transcripts in the configured archive, not just their own ticket.`;
      return respond(interaction, { embeds: [embeds.success(`${subject} archive access was ${enabled ? 'enabled' : 'removed'}. ${scope}`, 'Archive access saved')] });
    }
    if (subcommand === 'ticket-route') {
      staffAccess.requireOwner(interaction);
      const queue = interaction.options.getString('queue', true);
      const category = interaction.options.getChannel('category', true);
      if (!Object.hasOwn(tickets.LABELS, queue) || category.type !== ChannelType.GuildCategory || category.guildId !== interaction.guildId
        || Object.keys(tickets.LABELS).some((id) => id !== queue
          && String(setting(interaction.guildId, `ticket.categories.${id}`)) === String(category.id))) {
        throw new UserError('Choose a category in this server that is available for this queue.');
      }
      setSetting(interaction.guildId, `ticket.categories.${queue}`, String(category.id));
      return respond(interaction, { embeds: [embeds.success(
        `${tickets.LABELS[queue]} is mapped to <#${category.id}>. Use \`/setup status\` to review setup.`, 'Ticket route saved',
      )] });
    }
    if (subcommand === 'ticket-policy') {
      staffAccess.requireOwner(interaction);
      const queue = interaction.options.getString('queue', true);
      if (!Object.hasOwn(tickets.LABELS, queue)) throw new UserError('Choose an existing ticket queue.');
      const reviewer = interaction.options.getRole('reviewer');
      const allowed = interaction.options.getBoolean('allowed');
      const defaults = interaction.options.getBoolean('defaults');
      const participants = interaction.options.getBoolean('participants');
      if (Boolean(reviewer) !== (allowed !== null) || (defaults && reviewer)) {
        throw new UserError('Set reviewer and allowed together, or use defaults to restore the standard reviewer policy.');
      }
      if (reviewer && allowed && !staffRoles(interaction.guildId, interaction.guild).includes(reviewer.id)) {
        throw new UserError('Choose a role that is already configured for staff ticket work.');
      }
      const approvalKey = `ticket.approvalRoles.${queue}`;
      const participantsKey = `ticket.participantCloseRequests.${queue}`;
      if (reviewer || defaults || participants !== null) {
        transaction(() => {
          if (reviewer) {
            const saved = setting(interaction.guildId, approvalKey);
            const roles = new Set(Array.isArray(saved) ? saved.map(String) : []);
            if (allowed) roles.add(reviewer.id);
            else roles.delete(reviewer.id);
            setSetting(interaction.guildId, approvalKey, [...roles]);
          }
          if (defaults) clearSetting(interaction.guildId, approvalKey);
          if (participants !== null) setSetting(interaction.guildId, participantsKey, participants);
          audit.record({ guildId: interaction.guildId, kind: 'setup', actorId: interaction.user.id,
            detail: { action: 'ticket.queue_policy.saved', queue, reviewerId: reviewer?.id, allowed, defaults, participants } });
        });
      }
      const roles = setting(interaction.guildId, approvalKey);
      return respond(interaction, { embeds: [embeds.info({
        section: tickets.LABELS[queue], title: 'Ticket closure policy',
        fields: [
          { name: 'Reviewers', value: Array.isArray(roles) ? roles.map((id) => `<@&${id}>`).join(' · ') || 'Guild owner' : 'Standard queue policy and guild owner' },
          { name: 'Who can request closure', value: setting(interaction.guildId, participantsKey, false) ? 'Opener and invited participants' : 'Opener' },
        ],
      })] });
    }

    if (subcommand === 'status') {
      const plan = setup.buildPlan(interaction.guild);
      const message = ui.message([
        ui.card({
          eyebrow: 'EREBUS / SERVER STATUS',
          title: 'Configuration overview',
          description: 'This is a read-only check. Run `/setup all` to review a complete setup plan, including per-type ticket categories.',
          sections: [
            { title: 'EXISTING CHANNELS', body: `${Object.keys(plan.channels).length} feature destinations recognized.` },
            { title: 'ACCESS', body: `Member role: ${plan.memberRole?.name || 'Not identified'}\nTrusted staff roles: ${plan.staffRoles.ids.length}\nTicket categories: ${Object.keys(plan.ticketCategories || {}).length} types` },
            { title: 'LOGGING & AUTOMOD', body: `Log destination: ${plan.logChannel?.name || 'Not identified'}\nAutoMod: ${plan.changes.autoModNeedsEnable ? 'Not initialized' : 'Existing configuration preserved'}` },
          ],
          controls: [],
          footer: 'READ ONLY · NO SERVER CHANGES',
          accent: ui.COLORS.silver,
        }),
      ], { ephemeral: true });
      return respond(interaction, message);
    }

    staffAccess.requireOwner(interaction);
    const plan = setup.buildPlan(interaction.guild);
    const runId = setup.savePlan(interaction.guild.id, interaction.user.id, plan);
    try {
      const previewMessages = setup.previewMessages(plan, runId);
      // Each card is a separate ephemeral message. Discord's 4,000-character
      // Components V2 display-text limit is per message, not per container.
      for (const [index, payload] of previewMessages.entries()) {
        if (index === previewMessages.length - 1) {
          const name = 'erebus-setup-plan.json';
          payload.files = [new AttachmentBuilder(Buffer.from(JSON.stringify(plan, null, 2)), { name })];
          payload.components.push(ui.attachedFile(name));
        }
        await respond(interaction, payload);
      }
      return;
    } catch (error) {
      setup.markPlan(runId, 'preview_failed', error?.stack || error?.message || String(error));
      throw error;
    }
  },
};
