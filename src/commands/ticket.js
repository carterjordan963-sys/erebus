'use strict';

const { ChannelType, SlashCommandBuilder, AttachmentBuilder, PermissionFlagsBits } = require('discord.js');
const tickets = require('../systems/tickets');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { UserError, setting, requireLevel, canReadTicketArchive } = require('../services/permissions');
const { guard } = require('./shared');
const { capitalize } = require('../ui/text');

const MEMBER_ACTIONS = new Set(['close-cancel']);
const ARCHIVE_ACTIONS = new Set(['transcripts', 'transcript']);
const CLOSE_ACTIONS = { 'close-cancel': 'cancelled', 'close-approve': 'approved', 'close-deny': 'denied' };

function reasonOption(option, required = false) {
  return option.setName('reason').setDescription('Reason recorded with this action').setMaxLength(350).setRequired(required);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Ticket controls')
    .addSubcommand((sub) => sub.setName('close').setDescription('Confirm a staff close and archive the ticket transcript')
      .addStringOption((option) => reasonOption(option)))
    .addSubcommand((sub) => sub.setName('close-request').setDescription('Ask the ticket opener to confirm closure (staff sends, member decides)')
      .addStringOption((option) => reasonOption(option)))
    .addSubcommand((sub) => sub.setName('close-cancel').setDescription('Withdraw a closure request you made')
      .addStringOption((option) => reasonOption(option)))
    .addSubcommand((sub) => sub.setName('close-approve').setDescription('Approve a member’s closure request and archive the ticket')
      .addStringOption((option) => reasonOption(option)))
    .addSubcommand((sub) => sub.setName('close-deny').setDescription('Decline a closure request and leave the ticket open')
      .addStringOption((option) => reasonOption(option, true)))
    .addSubcommand((sub) => sub.setName('reopen').setDescription('Open a private follow-up linked to a closed ticket')
      .addIntegerOption((option) => option.setName('id').setDescription('Closed ticket number').setMinValue(1).setRequired(true)))
    .addSubcommand((sub) => sub.setName('manage').setDescription('Open private staff controls for the current ticket'))
    .addSubcommand((sub) => sub.setName('assign').setDescription('Assign this ticket to an eligible staff member')
      .addUserOption((option) => option.setName('member').setDescription('Staff member to assign. Omit to release the assignment')))
    .addSubcommand((sub) => sub.setName('transfer').setDescription('Move this ticket to another configured support queue')
      .addStringOption((option) => option.setName('queue').setDescription('Destination queue').setRequired(true)
        .addChoices(...Object.entries(tickets.LABELS).map(([value, name]) => ({ value, name })))))
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add someone to this ticket')
        .addUserOption((option) => option.setName('member').setDescription('Who to add').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove someone from this ticket')
        .addUserOption((option) => option.setName('member').setDescription('Who to remove').setRequired(true)),
    )
    .addSubcommand((sub) => sub.setName('stats').setDescription('Ticket queue overview'))
    .addSubcommand((sub) => sub.setName('status').setDescription('Check staff-only ticket queues and archive permissions'))
    .addSubcommand((sub) => sub.setName('transcripts').setDescription('Browse the full ticket history and saved transcript archive').addStringOption((option) => option.setName('status').setDescription('Filter tickets').addChoices({ name: 'All tickets', value: 'all' }, { name: 'Open tickets', value: 'open' }, { name: 'Closed tickets', value: 'closed' })).addUserOption((option) => option.setName('member').setDescription('Only tickets opened by this member')).addIntegerOption((option) => option.setName('limit').setDescription('Records per page (up to 15)').setMinValue(5).setMaxValue(15)).addIntegerOption((option) => option.setName('page').setDescription('Page number').setMinValue(1).setMaxValue(10000)))
    .addSubcommand((sub) => sub.setName('transcript').setDescription('Retrieve a saved ticket transcript').addIntegerOption((option) => option.setName('id').setDescription('Ticket number').setRequired(true)))
    .addSubcommand((sub) => sub.setName('inactivity').setDescription('Review or configure inactivity closing')
      .addIntegerOption((option) => option.setName('warning_hours').setDescription('Quiet hours before warning. Set to 0 to disable').setMinValue(0).setMaxValue(336))
      .addIntegerOption((option) => option.setName('close_hours').setDescription('Hours from the scheduled warning to the close deadline').setMinValue(1).setMaxValue(336))
      .addStringOption((option) => option.setName('queue').setDescription('Queue to review or configure. Omit for server defaults')
        .addChoices(...Object.entries(tickets.LABELS).map(([value, name]) => ({ value, name }))))
      .addBooleanOption((option) => option.setName('pause').setDescription('Pause or resume auto-close in this ticket'))),
  async execute({ interaction }) {
    const sub = interaction.options.getSubcommand();
    guard(interaction, MEMBER_ACTIONS.has(sub) || ARCHIVE_ACTIONS.has(sub) ? 'user' : 'staff');
    if (ARCHIVE_ACTIONS.has(sub) && !canReadTicketArchive(interaction.member, interaction.guild)) {
      throw new UserError('Ask the server owner for transcript archive access.');
    }

    if (sub === 'close-request' || Object.hasOwn(CLOSE_ACTIONS, sub)) {
      const ticket = tickets.currentTicket(interaction);
      const reason = tickets.closureReason(interaction.options.getString('reason'), { required: sub === 'close-deny' });
      if (sub === 'close-request') return tickets.requestClosure(interaction, ticket, 'staff', reason);
      return tickets.resolveClosure(interaction, ticket, CLOSE_ACTIONS[sub], reason);
    }

    if (sub === 'reopen') return tickets.reopen(interaction, interaction.options.getInteger('id', true));

    if (sub === 'status') {
      await interaction.deferReply({ ephemeral: true });
      const types = Object.keys(tickets.LABELS);
      const rows = [];
      for (const type of types) {
        const categoryId = setting(interaction.guildId, `ticket.categories.${type}`, null);
        const category = categoryId
          ? (interaction.guild.channels.cache.get(String(categoryId)) || await interaction.guild.channels.fetch(String(categoryId)).catch(() => null))
          : null;
        const exists = category?.type === ChannelType.GuildCategory;
        const hidden = exists && category.permissionsFor(interaction.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) === false;
        rows.push(`**${tickets.LABELS[type]}** · ${exists ? category.name : 'Category missing'} · ${hidden ? 'staff-only' : 'needs review'}`);
      }
      const supportId = setting(interaction.guildId, 'channels.support', null);
      const support = supportId
        ? (interaction.guild.channels.cache.get(String(supportId)) || await interaction.guild.channels.fetch(String(supportId)).catch(() => null))
        : null;
      const supportPanel = require('../services/panels').row(interaction.guildId, 'support');
      const supportMessage = support?.messages && supportPanel?.message_id
        ? await support.messages.fetch(String(supportPanel.message_id)).catch(() => null) : null;
      const selectorReady = Boolean(supportMessage && JSON.stringify(supportMessage.components || []).includes('e3:ticket:open'));
      const bot = interaction.guild.members.me;
      const canManageChannels = Boolean(bot?.permissions.has(PermissionFlagsBits.ManageChannels));
      const transcriptId = setting(interaction.guildId, 'channels.ticketTranscripts', null);
      const transcript = transcriptId
        ? (interaction.guild.channels.cache.get(String(transcriptId)) || await interaction.guild.channels.fetch(String(transcriptId)).catch(() => null))
        : null;
      const archiveCheck = tickets.archiveReadiness(interaction.guild, transcript);
      const archiveReady = archiveCheck.ready;
      const health = tickets.diagnostics(interaction.guild);
      return respond(interaction, {
        embeds: [embeds.info({
          section: 'Ticket diagnostics',
          title: 'Ticket routing status',
          description: rows.join('\n')
            + `\n\n**Public selector** ${selectorReady && support ? `<#${support.id}> · ready` : 'Needs review'}\n**Create private tickets** ${canManageChannels ? 'Ready' : 'Missing Manage Channels'}\n**Transcript archive** ${archiveReady ? 'Ready' : `Needs review — ${require('../panels/privacy').describe(archiveCheck).join(' ')}`}`,
          fields: [{ name: 'Records to review', value: `${health.unresolvedChannels} open records with unavailable channels · ${health.untrackedChannels} possible untracked channels · ${health.duplicateOpeners} openers with multiple tickets · ${health.failedNotices} closure notifications need retry · ${health.closeRetries} automatic close retries` }],
          footerNote: 'Read only · staff-only queues and a single public panel',
        })],
        ephemeral: true,
      });
    }

    if (sub === 'transcript') {
      const id = interaction.options.getInteger('id', true);
      const { ticket, transcript } = tickets.getSavedTranscript(interaction.guild.id, id);
      return respond(interaction, {
        embeds: [embeds.success(`Saved transcript for ticket **#${ticket.id}** · ${transcript.messages} messages · opened by <@${ticket.opener_id}>.`, 'Transcript retrieved')],
        files: [new AttachmentBuilder(Buffer.from(transcript.html, 'utf8'), { name: `erebus-ticket-${ticket.id}.html` })],
        ephemeral: true,
      });
    }

    if (sub === 'transcripts') {
      const status = interaction.options.getString('status') || 'all';
      const limit = interaction.options.getInteger('limit') || 15;
      const requestedPage = interaction.options.getInteger('page') || 1;
      const memberOption = interaction.options.getUser('member');
      const openerId = memberOption ? memberOption.id : null;
      const total = tickets.transcriptCount(interaction.guild.id, status, openerId);
      const pages = Math.max(1, Math.ceil(total / limit));
      const page = Math.min(requestedPage, pages);
      const rows = tickets.transcriptHistory(interaction.guild.id, status, limit, (page - 1) * limit, openerId);
      const lines = rows.length ? rows.map((row) => {
        const state = row.transcript_created_at ? `**${row.messages} messages saved**` : '*Transcript not saved*';
        const closed = row.closed_at ? ` · closed <t:${Math.floor(row.closed_at / 1000)}:R>` : '';
        return `**#${row.id} · ${tickets.LABELS[row.category] || row.category} · ${capitalize(row.status)}**\nOpened by <@${row.opener_id}>${closed}\n${state} · ${String(row.subject || 'No subject').slice(0, 55)}`;
      }).join('\n\n') : 'No tickets match that filter.';
      return respond(interaction, {
        embeds: [embeds.info({ section: 'PRIVATE STAFF ARCHIVE', title: `Ticket history · ${capitalize(status)}`, description: `Page ${page} of ${pages} · ${total} ticket record${total === 1 ? '' : 's'}${memberOption ? ` · filtered by ${memberOption.username}` : ''}\n\n${lines}`, footerNote: 'Use /ticket transcript with a ticket number to download its saved HTML transcript. Tickets are paginated newest first.' })],
        ephemeral: true,
      });
    }

    if (sub === 'inactivity') {
      requireLevel(interaction.member, 'owner', 'Only the owner can review or change inactivity policy.', interaction.guild);
      const warningHours = interaction.options.getInteger('warning_hours');
      const closeHours = interaction.options.getInteger('close_hours');
      const category = interaction.options.getString('queue');
      const pause = interaction.options.getBoolean('pause');
      const changesPolicy = warningHours !== null || closeHours !== null;
      if (pause !== null) {
        if (changesPolicy || category) throw new UserError('Use pause on its own inside the ticket.');
        const ticket = tickets.currentTicket(interaction);
        if (ticket.status === 'closed') throw new UserError('This ticket is closed.');
        tickets.setInactivityPause(ticket, pause, interaction.user.id);
        return respond(interaction, { embeds: [embeds.success(
          pause ? 'Automatic closure is paused in this ticket.' : 'Automatic closure is enabled for this ticket when its queue policy allows it.',
          pause ? 'Inactivity paused' : 'Inactivity resumed',
        )] });
      }
      const current = tickets.inactivityConfig(interaction.guild.id, category);
      const policy = changesPolicy ? tickets.setInactivityConfig(interaction.guild.id, {
        category, warningHours: warningHours ?? current.warningHours, closeHours: closeHours ?? current.closeHours,
      }) : current;
      if (changesPolicy) {
        tickets.ensureInactivitySweep(interaction.guildId);
      }
      return respond(interaction, {
        embeds: [embeds.info({
          section: category ? tickets.LABELS[category] : 'Server defaults',
          title: changesPolicy ? 'Inactivity policy saved' : 'Ticket inactivity policy',
          description: policy.enabled
            ? `Warn after **${policy.warningHours} hours**. Close after **${policy.warningHours + policy.closeHours} hours** of inactivity with a saved transcript. Replies from the opener, participants or authorized staff reset the timer.`
            : 'Automatic closing is disabled for this policy.',
        })],
        ephemeral: true,
      });
    }

    if (sub === 'stats') {
      const counts = tickets.stats(interaction.guild.id);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'SUPPORT',
            title: 'TICKET QUEUE',
            fields: [
              { name: 'Open', value: String(counts.open), inline: true },
              { name: 'Closed', value: String(counts.closed), inline: true },
            ],
          }),
        ],
      });
    }

    const ticket = tickets.currentTicket(interaction);
    if (sub === 'manage') return tickets.showStaffControls(interaction, ticket);
    if (sub === 'assign') return tickets.assign(interaction, ticket, interaction.options.getUser('member'));
    if (sub === 'transfer') return tickets.transfer(interaction, ticket, interaction.options.getString('queue', true));

    if (sub === 'add' || sub === 'remove') {
      return tickets.changeParticipant(interaction, ticket, interaction.options.getUser('member', true).id, sub);
    }

    if (sub === 'close') {
      return tickets.promptClose(interaction, ticket, tickets.closureReason(interaction.options.getString('reason')));
    }

    throw new UserError('That ticket action is not supported.');
  },
};
