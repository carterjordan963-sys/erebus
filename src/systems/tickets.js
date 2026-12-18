'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('tickets');

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const config = require('../config');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  AttachmentBuilder,
  escapeMarkdown,
} = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const ui = require('../services/components');
const text = require('../ui/text');
const interactions = require('../core/interactions');
const { setting, setSetting, staffRoles, archiveRoleIds, canReadTicketArchive, requireLevel, levelOf, UserError } = require('../services/permissions');
const { isInnerCircleRole } = require('../services/channelAccess');
const { canResolveTicket } = require('../services/commandAccess');
const audit = require('../services/audit');
const logger = require('../core/logger');
const scheduler = require('../services/scheduler');
const lifecycle = require('./ticketLifecycle');
const registry = require('../core/registry');
const componentFingerprint = require('../ui/fingerprint').fingerprint;
const { archiveReceiptState } = require('./ticketRecovery');
const supportOps = require('./support');

async function refreshTranscriptPanel(client, guildId) {
  try {
    const state = await require('../services/panels').syncOne(client, guildId, 'ticketTranscripts', { force: true, repair: true });
    if (!['updated', 'ok', 'created'].includes(state)) {
      logger.warn(`Ticket transcript panel refresh did not complete for ${guildId}: ${state}`);
    }
  } catch (error) {
    logger.warn(`Ticket transcript panel refresh failed for ${guildId}`, error);
  }
}

const LABELS = {
  general: 'General support',
  purchase: 'Purchase support',
  order: 'Order issue',
  payment: 'Payment question',
  report: 'Report a member',
  partnership: 'Partnership',
  other: 'Something else',
};
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const SUPPORT_BANNER_PATH = path.join(config.root, 'assets', 'banners', 'support.jpg');
const SUPPORT_BANNER_NAME = 'erebus-support-banner.jpg';
const PARTICIPANT_PERMISSION_FLAGS = {
  ViewChannel: PermissionFlagsBits.ViewChannel,
  SendMessages: PermissionFlagsBits.SendMessages,
  ReadMessageHistory: PermissionFlagsBits.ReadMessageHistory,
  AttachFiles: PermissionFlagsBits.AttachFiles,
};

function captureParticipantOverwrite(channel, memberId) {
  const overwrite = channel.permissionOverwrites.cache.get(String(memberId));
  if (!overwrite) return { exists: false };
  return { exists: true, allow: overwrite.allow.bitfield.toString(), deny: overwrite.deny.bitfield.toString() };
}

async function restoreParticipantOverwrite(channel, memberId, snapshot, reason, { compare = false } = {}) {
  const flags = Object.values(PARTICIPANT_PERMISSION_FLAGS).reduce((mask, flag) => mask | flag, 0n);
  const current = captureParticipantOverwrite(channel, memberId);
  const currentAllow = BigInt(current.allow || '0');
  const currentDeny = BigInt(current.deny || '0');
  if (compare && ((currentAllow & flags) !== flags || (currentDeny & flags))) {
    throw new UserError('This member’s permissions have changed since EREBUS added them. Review the overwrite in Discord.');
  }
  if (!snapshot?.exists && ((currentAllow | currentDeny) & ~flags) === 0n) {
    if (current.exists) await channel.permissionOverwrites.delete(String(memberId), reason);
    return;
  }
  const allow = BigInt(snapshot.allow || '0');
  const deny = BigInt(snapshot.deny || '0');
  const permissions = {};
  for (const [name, flagValue] of Object.entries(PARTICIPANT_PERMISSION_FLAGS)) {
    const flag = BigInt(flagValue);
    permissions[name] = (allow & flag) === flag ? true : (deny & flag) === flag ? false : null;
  }
  await channel.permissionOverwrites.edit(String(memberId), permissions, { reason });
}

function controls(ticket) {
  if (ticket.status !== 'open') return [];
  return [
    ui.actionRow(
      ui.button(interactions.cid('ticket', 'claim', ticket.id), ticket.claimed_by ? 'Release assignment' : 'Claim session', 2),
      ui.button(interactions.cid('ticket', 'note', ticket.id), 'Staff-only note', 2),
      ui.button(interactions.cid('ticket', 'closeConfirm', ticket.id), 'Close & remove channel', 4),
    ),
    ui.actionRow(ui.select(
      interactions.cid('ticket', 'priority', ticket.id),
      `Priority · ${text.capitalize(ticket.priority || 'normal')}`,
      PRIORITIES.map((value) => ({ label: value[0].toUpperCase() + value.slice(1), value, default: value === (ticket.priority || 'normal') })),
    )),
    ui.actionRow(ui.userSelect(interactions.cid('ticket', 'addParticipant', ticket.id), 'Add a member to this session')),
    ui.actionRow(ui.userSelect(interactions.cid('ticket', 'removeParticipant', ticket.id), 'Remove an added participant')),
  ];
}

/** Member-facing ticket actions are kept separate from the ephemeral staff controls. */
function memberControls(ticket) {
  if (ticket.status !== 'open') return [];
  const request = lifecycle.activeRequest(db(), ticket.id);
  // Closure proposals are staff-initiated. Keep the legacy withdrawal control
  // only for member-originated requests created before this workflow change.
  if (request?.direction === 'member' && String(request.requester_id) === String(ticket.opener_id)) {
    return [ui.actionRow(ui.button(interactions.cid('ticket', 'cancelCloseRequest', ticket.id), 'Withdraw closure request', 2))];
  }
  return [];
}

function hasAttachment(message, name) {
  const files = message?.attachments;
  if (!files) return false;
  const list = typeof files.values === 'function' ? [...files.values()] : Array.isArray(files) ? files : [];
  return list.some((file) => file?.name === name);
}

/**
 * The ticket session card. Banners are opt-in (`design.banners`). An update
 * (`asUpdate`, with the message being edited) keeps exactly what the posted
 * message shows, so the card never points at an attachment it does not have.
 */
function build(ticket, { asUpdate = false, notifyOpener = false, message = null } = {}) {
  const banner = asUpdate
    ? hasAttachment(message, SUPPORT_BANNER_NAME)
    : setting(ticket.guild_id, 'design.banners', false) === true && fs.existsSync(SUPPORT_BANNER_PATH);
  const requestDetails = [
    ticket.subject ? `**${ticket.subject}**` : '',
    ticket.intake_details || '',
  ].filter(Boolean).join('\n\n');
  const card = ui.card({
    eyebrow: `Private support · Session #${ticket.id}`,
    title: LABELS[ticket.category] || ticket.category,
    description: ticket.close_requested_at
      ? 'A closure request is pending. Replies and support can continue until it is resolved.'
      : 'Reply here if you need help. When everything is resolved, request closure below. Staff archive the transcript before the channel is removed.',
    sections: [
      ...(requestDetails ? [{ title: 'Request overview', body: requestDetails }] : []),
      {
        title: 'Session details',
        body: `**Opened by**  <@${ticket.opener_id}>\n**Priority**  ${text.capitalize(ticket.priority || 'normal')}\n**Assigned to**  ${ticket.claimed_by ? `<@${ticket.claimed_by}>` : 'Awaiting a staff member'}\n**Opened**  <t:${Math.floor(ticket.created_at / 1000)}:F>`,
      },
      {
        title: 'Reply here',
        body: 'Add the details or files staff need. Never share passwords or recovery codes.',
      },
    ],
    controls: memberControls(ticket),
    footer: `Support session #${ticket.id}`,
    accent: ticket.priority === 'urgent' ? ui.COLORS.red : ticket.priority === 'high' ? ui.COLORS.silver : ui.COLORS.bone,
    bannerUrl: banner ? `attachment://${SUPPORT_BANNER_NAME}` : '',
  });
  const messageComponents = [card];
  const files = !asUpdate && banner
    ? [new AttachmentBuilder(SUPPORT_BANNER_PATH, { name: SUPPORT_BANNER_NAME })]
    : [];
  return asUpdate
    ? ui.update(messageComponents, { allowedMentions: { parse: [], users: notifyOpener ? [ticket.opener_id] : [] } })
    : ui.message(messageComponents, { files, allowedMentions: { parse: [], users: notifyOpener ? [ticket.opener_id] : [] } });
}

function assertTicketGuild(interaction, ticket) {
  if (!interaction.guild || interaction.guild.id !== ticket.guild_id) {
    throw new UserError('That ticket belongs to a different server.');
  }
}

function assertStaff(interaction, ticket) {
  assertTicketContext(interaction, ticket);
  requireLevel(interaction.member, 'staff', 'Only configured staff can use ticket controls.', interaction.guild);
}

function assertTicketContext(interaction, ticket) {
  assertTicketGuild(interaction, ticket);
  if (String(interaction.channelId || '') !== String(ticket.channel_id)) {
    throw new UserError('That ticket action must be used inside its own ticket channel.');
  }
}

function assertTicketParticipant(interaction, ticket) {
  assertTicketContext(interaction, ticket);
  const userId = String(interaction.user?.id || '');
  if (userId === String(ticket.opener_id)) return true;
  const participant = db().prepare('SELECT 1 FROM ticket_participants WHERE ticket_id = ? AND user_id = ?').get(ticket.id, userId);
  if (!participant) throw new UserError('Only the ticket opener or an invited participant can respond to this closure request.');
  return true;
}

function assertQueueAccess(interaction, ticket) {
  assertTicketGuild(interaction, ticket);
  if (!canResolveTicket(interaction.member, interaction.guild, ticket)) {
    throw new UserError('Your staff role does not have closure access for this ticket queue.');
  }
}

function allowMemberCloseRequest(interaction, ticket) {
  if (String(interaction.user.id) === String(ticket.opener_id)) return true;
  if (!setting(ticket.guild_id, `ticket.participantCloseRequests.${ticket.category}`, false)) {
    throw new UserError('Only the ticket opener can request closure in this queue.');
  }
  return assertTicketParticipant(interaction, ticket);
}

function closureReason(value, { required = false } = {}) {
  const reason = String(value ?? '').trim();
  if (reason.length > 350) throw new UserError('Keep the reason to 350 characters.');
  if (!reason && required) throw new UserError('Enter a reason for this action.');
  return reason || null;
}

function closeRequestCard(ticket, request) {
  const pending = request.state === 'pending' || request.state === 'resolving';
  const staffProposal = request.direction === 'staff';
  const title = pending ? 'Closure request' : request.state === 'denied' ? 'Ticket left open' : 'Closure request withdrawn';
  let description = 'The request was withdrawn. Support can continue in this ticket.';
  if (request.state === 'denied') {
    description = staffProposal
      ? 'The customer chose to keep this ticket open. The ticket remains available for support.'
      : 'Staff reviewed the request and left this ticket open.';
  } else if (pending) {
    description = staffProposal
      ? 'A staff member has asked whether the issue is resolved. Choose **Yes, close ticket** to archive it, or **No, keep open** to continue the conversation.'
      : 'A member asked to close this ticket. The request is waiting for staff review.';
  }
  const sections = [];
  if (request.reason) sections.push({ title: 'Staff note', body: escapeMarkdown(request.reason) });
  if (request.resolution_reason && !pending) {
    sections.push({ title: 'Resolution', body: escapeMarkdown(request.resolution_reason) });
  }
  if (pending && !staffProposal) {
    sections.push({
      title: 'Next steps',
      body: 'Staff can use `/ticket close-approve` or `/ticket close-deny`. The requester can use `/ticket close-cancel`.',
    });
  }
  return ui.card({
    eyebrow: `EREBUS / Support · Ticket #${ticket.id}`,
    title,
    description,
    sections,
    controls: pending && staffProposal ? [ui.actionRow(
      ui.button(interactions.cid('ticket', 'closureAccept', ticket.id, request.id), 'Yes, close ticket', 3),
      ui.button(interactions.cid('ticket', 'closureDeny', ticket.id, request.id), 'No, keep open', 2),
    )] : [],
    accent: pending ? ui.COLORS.silver : ui.COLORS.muted,
  });
}

function closeRequestMessage(ticket, request) {
  return ui.message([closeRequestCard(ticket, request)], { allowedMentions: { parse: [], repliedUser: false } });
}

async function refreshTicketPanel(channel, ticketId) {
  const current = load(ticketId);
  if (!current.message_id || !channel?.messages) return;
  const panel = await channel.messages.fetch(String(current.message_id));
  if (panel.author?.id !== channel.client.user.id) return;
  await panel.edit(ticketPanelEdit(current, panel));
}

function ticketPanelEdit(ticket, message) {
  if ((Number(message.flags?.bitfield ?? message.flags ?? 0) & ui.FLAGS.IS_COMPONENTS_V2) !== 0) {
    return build(ticket, { asUpdate: true, message });
  }
  // A 5.x embed panel becomes the card; its old attachments are dropped.
  return { ...build(ticket), content: null, embeds: [], attachments: [] };
}

async function refreshCloseRequest(channel, ticket, request, state, reason = null) {
  if (request.message_id) {
    try {
      const message = await channel.messages.fetch(String(request.message_id));
      if (message.author?.id === channel.client.user.id) {
        await message.edit(ui.update([closeRequestCard(ticket, {
          ...request, state, resolution_reason: reason,
        })], { allowedMentions: { parse: [], repliedUser: false } }));
      }
    } catch (error) {
      logger.warn(`Close request #${request.id} resolved; its notification could not be updated`, error);
    }
  }
  await refreshTicketPanel(channel, ticket.id).catch((error) => logger.warn(`Ticket #${ticket.id} panel refresh failed`, error));
}

function ticketCategoryName(category) {
  return `tickets-${String(category).toLowerCase()}`;
}

function ticketStaffRoleIds(guild) {
  return [...new Set(staffRoles(guild.id, guild).map(String))].filter((id) => {
    const role = guild.roles.cache.get(String(id));
    return role && role.id !== guild.id && !role.managed;
  });
}

function ticketAccessRoleIds(guild) {
  const ids = new Set(ticketStaffRoleIds(guild));
  for (const role of guild.roles.cache.values()) {
    if (isInnerCircleRole(role)) ids.add(String(role.id));
  }
  return [...ids].filter((id) => {
    const role = guild.roles.cache.get(String(id));
    return role && role.id !== guild.id && !role.managed;
  });
}

async function ensureTicketCategory({ guild, category }) {
  const key = `ticket.categories.${category}`;
  const savedId = setting(guild.id, key);
  const duplicateRoute = savedId && Object.keys(LABELS).some((otherType) =>
    otherType !== category && String(setting(guild.id, `ticket.categories.${otherType}`, '') || '') === String(savedId),
  );
  const normalize = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const canonical = ticketCategoryName(category);
  const isPrivateRoute = (channel) => channel?.type === ChannelType.GuildCategory
    && channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) === false;
  const saved = savedId && !duplicateRoute
    ? guild.channels.cache.get(String(savedId)) || await guild.channels.fetch(String(savedId)).catch(() => null)
    : null;
  const mappedToAnotherQueue = Object.keys(LABELS).some((otherType) =>
    otherType !== category && ticketCategoryName(otherType) === normalize(saved?.name));
  if (!mappedToAnotherQueue && isPrivateRoute(saved)) return saved;

  const matches = [...guild.channels.cache.values()].filter((channel) =>
    isPrivateRoute(channel) && normalize(channel.name) === canonical);
  if (matches.length === 1 && !duplicateRoute) return matches[0];
  throw new UserError(`The ${LABELS[category]} queue needs a private category. Ask the owner to map it with \`/setup ticket-route\` or review \`/setup all\`.`);
}

async function open({ client, guild, member, category, subject, details, reply, onCreated, reopenedFrom = null, actorId = member.id }) {
  if (!Object.prototype.hasOwnProperty.call(LABELS, category)) {
    throw new UserError('That ticket category is not valid. Please choose from the current support panel.');
  }

  const lockKey = `ticket-open:${guild.id}:${member.id}`;
  if (!registry.claim(lockKey, 5 * 60_000)) {
    throw new UserError('Your ticket is already being created. Please wait a moment before trying again.');
  }

  try {
    const existing = db()
      .prepare(`SELECT * FROM tickets WHERE guild_id = ? AND opener_id = ? AND status IN ('open', 'closing') LIMIT 1`)
      .get(guild.id, member.id);
    if (existing) {
      return reply({ embeds: [embeds.warning(`You already have a ticket open: <#${existing.channel_id}>.`)] });
    }

    // Never trust legacy configuration here: a stale @everyone staff role would
    // override the private channel's @everyone deny and expose every ticket.
    const staff = ticketAccessRoleIds(guild);
    const parentChannel = await ensureTicketCategory({ client, guild, category });
    const parent = parentChannel.id;
    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
      throw new UserError('EREBUS needs Manage Channels to create a private support ticket.');
    }
    const overwrites = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: member.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles],
      },
      {
        id: client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.AttachFiles,
        ],
      },
      ...staff.map((id) => ({
        id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
      })),
    ];

    const channel = await guild.channels.create({
      name: `ticket-${member.user.username}`.slice(0, 90).toLowerCase().replace(/[^a-z0-9-]/g, '-'),
      type: ChannelType.GuildText,
      parent,
      permissionOverwrites: overwrites,
      reason: `Ticket opened by ${member.user.tag} · ${LABELS[category]}`,
    });

    // Discord must confirm the exact parent before EREBUS reports success.
    // lockPermissions:false preserves the ticket's private per-member overwrites.
    let ticketId = null;
    let ticket;
    try {
      if (String(channel.parentId || '') !== String(parent)) {
        await channel.setParent(parent, { lockPermissions: false, reason: `EREBUS ticket route repair: ${category}` });
      }
      const required = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory];
      if (String(channel.parentId || '') !== String(parent)
        || channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) !== false
        || !channel.permissionsFor(member)?.has(required)
        || staff.some((id) => !channel.permissionsFor(guild.roles.cache.get(id))?.has(required))) {
        throw new UserError('Discord did not confirm the ticket route and private access. Ask the server owner to review ticket setup.');
      }
      const now = Date.now();
      const result = db()
        .prepare(
          `INSERT INTO tickets (guild_id, channel_id, opener_id, category, subject, intake_details, status, priority, created_at, last_activity_at, sla_due_at, reopened_from)
           VALUES (?, ?, ?, ?, ?, ?, 'open', 'normal', ?, ?, ?, ?)`,
        )
        .run(guild.id, channel.id, member.id, category, subject || null, details || null, now, now,
          supportOps.slaDueAt(guild.id, 'normal', now), reopenedFrom);
      ticketId = Number(result.lastInsertRowid);
      ticket = load(ticketId);
      supportOps.scheduleSla(ticket);
      const panelMessage = await channel.send(build(ticket, { notifyOpener: true }));
      db().prepare('UPDATE tickets SET message_id = ? WHERE id = ?').run(panelMessage.id, ticket.id);
      if (typeof onCreated === 'function') await onCreated({ ticket, channel, parentChannel });
    } catch (error) {
      if (ticketId) {
        scheduler.cancel('support.ticket-sla', { ticketId: Number(ticketId) });
        db().prepare('DELETE FROM tickets WHERE id = ?').run(ticketId);
      }
      await channel.delete('Ticket setup failed; removing the incomplete private channel').catch(() => {});
      throw error;
    }
    const access = staff.map((id) => ({ roleId: id, overwrite: captureParticipantOverwrite(channel, id) }));
    await audit.emit(client, {
      guildId: guild.id,
      kind: 'ticket',
      actorId,
      channelId: channel.id,
      detail: { ticketId, ticketType: category, categoryId: parentChannel.id, verifiedParentId: channel.parentId, reopenedFrom, access },
      embed: embeds.log({ title: reopenedFrom ? 'Ticket follow-up opened' : 'Ticket opened', description: `${LABELS[category]} · #${ticketId}` }),
    }).catch((error) => logger.warn(`Ticket #${ticketId} opened but its audit entry failed`, error));
    return reply({ embeds: [embeds.success(`The private ticket is ready in <#${channel.id}>.`, reopenedFrom ? 'Ticket follow-up opened' : 'Ticket opened')] });
  } finally {
    registry.release(lockKey);
  }
}

function load(id) {
  const numeric = Number(id);
  if (!Number.isSafeInteger(numeric) || numeric <= 0) throw new UserError('That ticket reference is invalid.');
  const ticket = db().prepare('SELECT * FROM tickets WHERE id = ?').get(numeric);
  if (!ticket) throw new UserError('That ticket no longer exists.');
  return ticket;
}

function currentTicket(interaction) {
  const ticket = db().prepare('SELECT * FROM tickets WHERE guild_id = ? AND channel_id = ?')
    .get(String(interaction.guildId), String(interaction.channelId));
  if (!ticket) throw new UserError('Use this command inside an EREBUS ticket channel.');
  return ticket;
}

async function reopen(interaction, ticketId) {
  const ticket = load(ticketId);
  assertQueueAccess(interaction, ticket);
  if (ticket.status !== 'closed') throw new UserError('Only a closed ticket can have a follow-up.');
  await interaction.deferReply({ ephemeral: true });
  const opener = await interaction.guild.members.fetch(String(ticket.opener_id)).catch(() => null);
  if (!opener || opener.user.bot) throw new UserError('The original ticket opener is no longer a member of this server.');
  return open({
    client: interaction.client, guild: interaction.guild, member: opener, category: ticket.category,
    subject: ticket.subject, details: `Follow-up to ticket #${ticket.id}.`, reopenedFrom: ticket.id,
    actorId: interaction.user.id, reply: (payload) => interaction.editReply(payload),
  });
}

function staffControls(ticket, asUpdate = false) {
  const card = ui.card({
    eyebrow: `EREBUS / Staff · Ticket #${ticket.id}`,
    title: 'Ticket controls',
    description: `Assigned to ${ticket.claimed_by ? `<@${ticket.claimed_by}>` : 'no one'} · ${ticket.priority || 'normal'} priority`,
    controls: controls(ticket),
  });
  return asUpdate ? ui.update([card], { allowedMentions: { parse: [] } })
    : ui.message([card], { ephemeral: true, allowedMentions: { parse: [] } });
}

function showStaffControls(interaction, ticket) {
  assertStaff(interaction, ticket);
  if (ticket.status !== 'open') throw new UserError('This ticket is already closing or closed.');
  return interaction.reply(staffControls(ticket));
}

async function assign(interaction, ticket, user) {
  assertTicketContext(interaction, ticket);
  assertQueueAccess(interaction, ticket);
  await interaction.deferReply({ ephemeral: true });
  if (user && !(await interaction.guild.members.fetch(user.id).then((member) =>
    !member.user.bot && canResolveTicket(member, interaction.guild, ticket)).catch(() => false))) {
    throw new UserError('Choose a current staff member with closure access for this ticket queue.');
  }
  const changed = db().prepare("UPDATE tickets SET claimed_by = ? WHERE id = ? AND status = 'open'")
    .run(user?.id ?? null, ticket.id).changes;
  if (!changed) throw new UserError('This ticket is already closing or closed.');
  lifecycle.ticketEvent(db(), ticket, 'ticket.assigned', {
    actorId: interaction.user.id, prior: ticket.claimed_by, next: user?.id ?? null,
  });
  await refreshTicketPanel(interaction.channel, ticket.id).catch((error) => logger.warn(`Ticket #${ticket.id} panel refresh failed`, error));
  return interaction.editReply({ embeds: [embeds.success(user ? `Assigned to <@${user.id}>.` : 'The ticket is unassigned.', 'Ticket assignment updated')] });
}

async function transfer(interaction, ticket, category) {
  assertTicketContext(interaction, ticket);
  assertQueueAccess(interaction, ticket);
  if (!Object.hasOwn(LABELS, category) || ticket.category === category) throw new UserError('Choose a different ticket queue.');
  if (!canResolveTicket(interaction.member, interaction.guild, { ...ticket, category })) {
    throw new UserError('You need closure access in the source and destination queues.');
  }
  await interaction.deferReply({ ephemeral: true });
  const key = `ticket-transfer:${ticket.id}`;
  if (!registry.claim(key, 60_000)) throw new UserError('Another transfer is already in progress.');
  try {
    const current = load(ticket.id);
    if (current.status !== 'open' || current.close_requested_at) {
      throw new UserError('Resolve the current closure request before transferring this ticket.');
    }
    const destination = await ensureTicketCategory({ guild: interaction.guild, category });
    const { channel } = await resolveTicketChannel(interaction.guild, current, { force: true });
    if (!channel?.setParent) throw new UserError('The ticket channel is unavailable.');
    const previousParent = channel.parentId;
    const moved = await channel.setParent(destination.id, { lockPermissions: false, reason: `EREBUS ticket #${ticket.id} queue transfer` });
    const changed = moved.parentId === destination.id && db().prepare(`
      UPDATE tickets SET category = ?, claimed_by = NULL WHERE id = ? AND status = 'open'
        AND category = ? AND close_requested_at IS NULL
    `).run(category, current.id, current.category).changes;
    if (!changed) {
      await channel.setParent(previousParent, { lockPermissions: false, reason: 'EREBUS ticket transfer could not be saved' })
        .catch((error) => logger.error(`Ticket #${ticket.id} transfer rollback requires review`, error));
      throw new UserError('The ticket route changed while the transfer was in progress. Review its current location before retrying.');
    }
    lifecycle.ticketEvent(db(), current, 'ticket.transferred', {
      actorId: interaction.user.id, prior: current.category, next: category, destinationId: destination.id,
    });
    await refreshTicketPanel(channel, current.id).catch((error) => logger.warn(`Ticket #${ticket.id} panel refresh failed`, error));
    return interaction.editReply({ embeds: [embeds.success(`The ticket is now in **${LABELS[category]}**.`, 'Ticket transferred')] });
  } finally {
    registry.release(key);
  }
}

async function updateTicketControl(interaction, ticket) {
  if (String(interaction.message?.id) === String(ticket.message_id)) {
    await interaction.update(build(ticket, { asUpdate: true, message: interaction.message }));
  } else {
    await interaction.update(staffControls(ticket, true));
    await refreshTicketPanel(interaction.channel, ticket.id).catch((error) => logger.warn(`Ticket #${ticket.id} panel refresh failed`, error));
  }
}

function buildIntakeModal(category) {
  if (!Object.prototype.hasOwnProperty.call(LABELS, category)) {
    throw new UserError('That ticket category is not valid. Choose a current option from the support panel.');
  }
  const subject = new TextInputBuilder()
    .setCustomId('subject')
    .setLabel('What is this about?')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('e.g. Order delivery question')
    .setMaxLength(80)
    .setRequired(true);
  const details = new TextInputBuilder()
    .setCustomId('details')
    .setLabel('Tell us what you need')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Describe the issue or request...')
    .setMinLength(8)
    .setMaxLength(1500)
    .setRequired(true);
  const reference = new TextInputBuilder()
    .setCustomId('reference')
    .setLabel('Order or reference (optional)')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('Order number or reference')
    .setMaxLength(120)
    .setRequired(false);
  return new ModalBuilder()
    .setCustomId(interactions.cid('ticket', 'intake', category))
    .setTitle(`New ${LABELS[category]} request`)
    .addComponents(
      new ActionRowBuilder().addComponents(subject),
      new ActionRowBuilder().addComponents(details),
      new ActionRowBuilder().addComponents(reference),
    );
}

mod.select('ticket', 'open', async ({ interaction }) => {
  if (!interaction.guild) throw new UserError('Tickets can only be opened inside the server.');
  await interaction.showModal(buildIntakeModal(interaction.values[0]));
});

mod.button('ticket', 'openType', async ({ interaction, args }) => {
  if (!interaction.guild) throw new UserError('Tickets can only be opened inside the server.');
  const category = String(args[0] || '');
  await interaction.showModal(buildIntakeModal(category));
});

mod.modal('ticket', 'intake', async ({ interaction, client }) => {
  const category = interactions.parse(interaction.customId).args[0];
  const subject = interaction.fields.getTextInputValue('subject').trim();
  const answer = interaction.fields.getTextInputValue('details').trim();
  const reference = interaction.fields.getTextInputValue('reference')?.trim() || '';
  if (!subject || answer.length < 8) throw new UserError('Add a subject and a few details so the team knows how to help.');
  const details = reference ? `${answer}\n\n**Reference:** ${reference}` : answer;
  await interaction.deferReply({ ephemeral: true });
  await open({
    client,
    guild: interaction.guild,
    member: interaction.member,
    category,
    subject,
    details,
    reply: (payload) => interaction.editReply(payload),
  });
});

mod.button('ticket', 'claim', async ({ interaction, args }) => {
  const ticket = load(args[0]);
  assertStaff(interaction, ticket);
  if (ticket.status !== 'open') throw new UserError('Reopen this ticket before claiming it.');
  if (ticket.claimed_by && ticket.claimed_by !== interaction.user.id) {
    throw new UserError('This ticket is assigned to another staff member.');
  }
  const next = ticket.claimed_by === interaction.user.id ? null : interaction.user.id;
  const changed = db().prepare("UPDATE tickets SET claimed_by = ? WHERE id = ? AND status = 'open' AND claimed_by IS ?")
    .run(next, ticket.id, ticket.claimed_by).changes;
  if (!changed) throw new UserError('The ticket assignment changed. Open the staff controls again.');
  await updateTicketControl(interaction, { ...ticket, claimed_by: next });
});

async function buildTranscript(channel, ticket, { persist = true } = {}) {
  const collected = [];
  let before;
  const messageLimit = 10_000;
  while (true) {
    const limit = collected.length >= messageLimit ? 1 : 100;
    const batch = await channel.messages.fetch({ limit, cache: false, ...(before ? { before } : {}) });
    if (!batch.size) break;
    if (collected.length >= messageLimit) {
      throw new UserError('This ticket exceeds the 10,000-message transcript limit. The channel remains open.');
    }
    collected.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  collected.reverse();

  const rows = collected.map((message) => {
    const author = `${escapeHtml(message.author?.tag || 'Unknown user')} (${escapeHtml(message.author?.id || '')})`;
    const timestamp = new Date(message.createdTimestamp || Date.now()).toISOString();
    const text = escapeHtml(message.content || '');
    const attachments = [...(message.attachments?.values?.() || [])]
      .filter((attachment) => /^https?:\/\//i.test(attachment.url || ''))
      .map((attachment) => `<li><a href="${escapeHtml(attachment.url)}">${escapeHtml(attachment.name || 'Attachment')}</a>${attachment.size ? ` · ${Number(attachment.size)} bytes` : ''}</li>`)
      .join('');
    const attachmentBlock = attachments ? `<ul>${attachments}</ul>` : '';
    const embedsText = (message.embeds || []).map((item) => [
      item.title, item.description, ...(item.fields || []).map(({ name, value }) => `${name}\n${value}`), item.footer?.text,
    ].filter(Boolean).join('\n')).filter(Boolean).map((value) => `<div>${escapeHtml(value)}</div>`).join('');
    const body = text || (!attachments && !embedsText ? '<em>Non-text message</em>' : '');
    return `<article><header><strong>${author}</strong><time>${escapeHtml(timestamp)}</time></header><div>${body}</div>${embedsText}${attachmentBlock}</article>`;
  }).join('\n');

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>EREBUS Ticket #${ticket.id}</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;padding:36px;background:#07090d;color:#e7eaf0;font:14px/1.6 Inter,ui-sans-serif,system-ui,sans-serif}main{max-width:900px;margin:auto}.eyebrow{color:#929aa8;letter-spacing:.16em;text-transform:uppercase;font-size:11px}h1{font-size:26px;letter-spacing:-.03em;margin:8px 0 4px}.meta{color:#9ca5b3;margin:0 0 28px;border-bottom:1px solid #242a34;padding-bottom:18px}article{padding:14px 16px;margin:0 0 12px;background:#10141b;border:1px solid #242a34;border-radius:10px}header{display:flex;justify-content:space-between;gap:16px;color:#c7ced9;font-size:12px;margin-bottom:9px}time{color:#7f8998;white-space:nowrap}article div{white-space:pre-wrap;overflow-wrap:anywhere}ul{margin:8px 0 0;padding-left:20px}a{color:#d4dbe6}footer{margin-top:26px;color:#697383;font-size:11px;letter-spacing:.1em}
</style></head><body><main><div class="eyebrow">EREBUS / SUPPORT ARCHIVE</div><h1>Ticket #${ticket.id} · ${escapeHtml(LABELS[ticket.category] || ticket.category)}</h1><p class="meta">Opened by ${escapeHtml(ticket.opener_id)} · Created ${new Date(ticket.created_at).toISOString()} · ${collected.length} messages</p>${rows || '<p>No messages were available when this transcript was created.</p>'}<footer>PRIVATE SUPPORT RECORD · HANDLE ACCORDING TO SERVER RETENTION POLICY</footer></main></body></html>`;

  if (Buffer.byteLength(html, 'utf8') > 16 * 1024 * 1024) {
    throw new UserError('This transcript exceeds the 16 MiB export limit. The channel remains open.');
  }
  if (persist) db().prepare(
    `INSERT INTO ticket_transcripts (ticket_id, html, messages, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (ticket_id) DO UPDATE SET html = excluded.html, messages = excluded.messages, created_at = excluded.created_at
     WHERE ticket_transcripts.archive_message_id IS NULL`,
  ).run(ticket.id, html, collected.length, Date.now());

  return { html, messages: collected.length };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function promptClose(interaction, ticket, reason = null) {
  assertTicketContext(interaction, ticket);
  assertQueueAccess(interaction, ticket);
  if (ticket.status !== 'open') throw new UserError('This ticket is already closing or closed.');
  const input = new TextInputBuilder().setCustomId('reason').setLabel('Reason for closing this ticket')
    .setStyle(TextInputStyle.Paragraph).setMaxLength(350).setRequired(true);
  if (reason) input.setValue(reason);
  const modal = new ModalBuilder().setCustomId(interactions.cid('ticket', 'closeSubmit', ticket.id))
    .setTitle(`Archive and close ticket #${ticket.id}`.slice(0, 45))
    .addComponents(new ActionRowBuilder().addComponents(input));
  await interaction.showModal(modal);
}

function requireActiveRequest(ticket, message = null, requestId = null) {
  const request = lifecycle.activeRequest(db(), ticket.id);
  if (ticket.status !== 'open' || !request || request.state !== 'pending'
    || request.guild_id !== ticket.guild_id || request.channel_id !== ticket.channel_id) {
    throw new UserError('This ticket has no pending closure request.');
  }
  if ((requestId != null && String(request.id) !== String(requestId))
    || (message && String(request.message_id || '') !== String(message.id))) {
    throw new UserError('This closure request has expired. Use the current request in this ticket.');
  }
  return request;
}

async function deliverCloseRequest(interaction, ticket, request) {
  const key = `ticket-close-notification:${request.id}`;
  if (!registry.claim(key, 60_000)) return { messageId: request.message_id, delivering: true };
  try {
    if (request.message_id) {
      try {
        await interaction.channel.messages.fetch({ message: String(request.message_id), force: true });
        return { messageId: request.message_id };
      } catch (error) {
        if (Number(error?.code) !== 10008) throw error;
      }
    }
    const current = lifecycle.activeRequest(db(), ticket.id);
    if (current?.id !== request.id || current.state !== 'pending') return { resolved: true };
    const posted = await interaction.channel.send({
      ...closeRequestMessage(ticket, request),
      nonce: `er-close-${request.id}`,
      enforceNonce: true,
    });
    if (!lifecycle.noteNotification(db(), request, String(posted.id))) {
      await posted.delete().catch(() => {});
      return { resolved: true };
    }
    return { messageId: String(posted.id) };
  } catch (error) {
    lifecycle.noteNotification(db(), request, null);
    logger.warn(`Ticket closure request #${request.id} was saved but its notification needs retry`, error);
    return { failed: true };
  } finally {
    registry.release(key);
  }
}

async function requestClosure(interaction, ticket, direction, reason) {
  assertTicketContext(interaction, ticket);
  if (direction === 'member') allowMemberCloseRequest(interaction, ticket);
  else assertStaff(interaction, ticket);
  if (ticket.status !== 'open') throw new UserError('This ticket is already closing or closed.');
  await interaction.deferReply({ ephemeral: true });
  const actorId = String(interaction.user.id);
  const { request, created } = lifecycle.createRequest(db(), ticket, { actorId, direction, reason });
  if (!request) throw new UserError('This ticket is already closing or closed.');
  if (request.requester_id !== actorId || request.direction !== direction || request.state !== 'pending') {
    const next = request.direction === 'staff'
      ? 'The opener or an invited participant can answer it.'
      : 'Staff can review it and its requester can cancel it.';
    throw new UserError(`A closure request is already active. ${next}`);
  }
  const notice = await deliverCloseRequest(interaction, ticket, request);
  await refreshTicketPanel(interaction.channel, ticket.id).catch((error) => logger.warn(`Ticket #${ticket.id} panel refresh failed`, error));
  const path = direction === 'member' ? '/ticket close-request' : '/ticket close-request';
  const description = notice.resolved ? 'This request was resolved while its notification was being posted.'
    : notice.failed ? `Your request is saved. Run \`${path}\` again to retry the ticket notification.`
      : notice.delivering ? 'Your request is saved and the ticket notification is being posted.'
        : direction === 'staff' ? 'The ticket opener can choose **Yes, close ticket** or **No, keep open**. No staff approval step is needed.'
          : 'Staff can approve or deny this legacy request. Use `/ticket close-cancel` to withdraw it.';
  return interaction.editReply({
    embeds: [embeds[notice.failed ? 'warning' : 'success'](description, created ? 'Closure request saved' : 'Closure request status')],
  });
}

async function resolveClosure(interaction, ticket, action, reason, { requestId = null, button = false } = {}) {
  assertTicketContext(interaction, ticket);
  const request = requireActiveRequest(ticket, button ? interaction.message : null, requestId);
  const actorId = String(interaction.user.id);
  if (button) {
    if (request.direction !== 'staff') throw new UserError('Staff review this request using the ticket commands.');
    assertTicketParticipant(interaction, ticket);
  } else if (action === 'cancelled') {
    if (request.requester_id !== actorId) throw new UserError('Only the person who made this request can withdraw it.');
    if (request.direction === 'member') allowMemberCloseRequest(interaction, ticket);
    else assertStaff(interaction, ticket);
  } else {
    assertQueueAccess(interaction, ticket);
    if (request.direction !== 'member') {
      throw new UserError('This request is waiting for the ticket opener or an invited participant.');
    }
  }
  if (action === 'approved') {
    return finalizeTicketClose(interaction, ticket, {
      reason: reason || request.reason || (button ? 'Customer confirmed the issue was resolved' : 'Staff approved the closure request'),
      requestId: request.id,
    });
  }
  await interaction.deferReply({ ephemeral: true });
  if (!lifecycle.resolveRequest(db(), ticket, request.id, { state: action, actorId, reason })) {
    throw new UserError('This request has already been answered or another person is closing the ticket.');
  }
  await refreshCloseRequest(interaction.channel, ticket, request, action, reason);
  return interaction.editReply({
    embeds: [embeds.success('The ticket is still open.', action === 'denied' ? 'Closure request declined' : 'Closure request withdrawn')],
  });
}

mod.button('ticket', 'requestClose', async ({ interaction, args }) => {
  const ticket = load(args[0]);
  await requestClosure(interaction, ticket, 'member', null);
});

mod.button('ticket', 'cancelCloseRequest', async ({ interaction, args }) => {
  const ticket = load(args[0]);
  const request = requireActiveRequest(ticket);
  await resolveClosure(interaction, ticket, 'cancelled', null, { requestId: request.id });
});

mod.button('ticket', 'closureDeny', ({ interaction, args }) =>
  resolveClosure(interaction, load(args[0]), 'denied', 'Customer chose to keep the ticket open', { requestId: args[1], button: true }));
mod.button('ticket', 'closureAccept', ({ interaction, args }) =>
  resolveClosure(interaction, load(args[0]), 'approved', null, { requestId: args[1], button: true }));
mod.button('ticket', 'inactivityKeepAlive', async ({ interaction, args }) => {
  const ticket = load(args[0]);
  assertTicketParticipant(interaction, ticket);
  const warningAt = Number(args[1]);
  if (!Number.isSafeInteger(warningAt) || warningAt <= 0) throw new UserError('This inactivity reminder is invalid.');
  const now = Date.now();
  const changed = db().prepare(`
    UPDATE tickets SET last_activity_at = ?, inactivity_warned_at = NULL, inactivity_warning_message_id = NULL, inactivity_retry_at = NULL
    WHERE id = ? AND status = 'open' AND inactivity_paused = 0 AND inactivity_warned_at = ?
  `).run(now, ticket.id, warningAt).changes;
  if (!changed) throw new UserError('This inactivity reminder has expired. The ticket has already received activity or changed state.');
  lifecycle.ticketEvent(db(), ticket, 'ticket.inactivity.member_confirmed', {
    actorId: String(interaction.user.id), prior: 'warned', next: 'active', at: now,
  });
  await interaction.update({
    embeds: [embeds.success('Thanks for confirming. This ticket will stay open, and the 24-hour inactivity timer has restarted.', 'Ticket kept open')],
    components: [],
    allowedMentions: { parse: [], repliedUser: false },
  });
  await refreshTicketPanel(interaction.channel, ticket.id).catch((error) => logger.warn(`Ticket #${ticket.id} panel refresh failed`, error));
});
mod.button('ticket', 'closeConfirm', ({ interaction, args }) => promptClose(interaction, load(args[0])));
mod.button('ticket', 'close', ({ interaction, args }) => promptClose(interaction, load(args[0])));
mod.button('ticket', 'closeConfirmed', ({ interaction, args }) => promptClose(interaction, load(args[0])));
mod.button('ticket', 'closeCancel', async ({ interaction, args }) => {
  assertTicketContext(interaction, load(args[0]));
  await interactions.respond(interaction, { embeds: [embeds.info({ title: 'Ticket left open' })] });
});
mod.modal('ticket', 'closeSubmit', async ({ interaction, args }) => {
  const ticket = load(args[0]);
  assertTicketContext(interaction, ticket);
  assertQueueAccess(interaction, ticket);
  const reason = closureReason(interaction.fields.getTextInputValue('reason'), { required: true });
  await finalizeTicketClose(interaction, ticket, { reason });
});

async function abandonClose(ticket, archiveMessage, retryAt = null, receiptId = archiveMessage?.id) {
  // Never reopen a ticket while a provisional transcript message may still be
  // sitting in the archive. Keep the close lock and let the recovery sweep retry.
  if (archiveMessage) {
    try {
      await archiveMessage.delete();
    } catch (error) {
      if (Number(error?.code) !== 10008) {
        logger.warn(`Provisional archive for ticket #${ticket.id} could not be removed; close remains pending`, error);
        return false;
      }
    }
  }
  if (receiptId) {
    db().prepare(`UPDATE ticket_transcripts SET archive_channel_id = NULL, archive_message_id = NULL
      WHERE ticket_id = ? AND archive_message_id = ?`).run(ticket.id, String(receiptId));
  }
  lifecycle.rollbackClose(db(), ticket.id, retryAt);
  return true;
}

async function closeWithTranscript(client, guild, channel, ticket, { reason, actorId, requestId = null, automatic = null }) {
  if (!channel?.isTextBased?.()) throw new UserError('The ticket channel is unavailable. Check the ticket status before retrying.');
  if (!channel.permissionsFor(guild.members.me)?.has(PermissionFlagsBits.ManageChannels)) {
    throw new UserError('EREBUS needs Manage Channels in this ticket before it can close it.');
  }
  const started = automatic
    ? lifecycle.beginInactivityClose(db(), ticket.id, { ...automatic, reason })
    : lifecycle.beginClose(db(), ticket.id, { actorId, reason, requestId });
  if (!started) return null;

  const retryAt = automatic ? Date.now() + lifecycle.RETRY_MS : null;
  let archiveMessage;
  let transcript;
  try {
    const archive = await ticketArchive(guild);
    const readiness = archiveReadiness(guild, archive);
    if (!readiness.ready || String(archive?.id) === String(channel.id)) {
      const why = String(archive?.id) === String(channel.id)
        ? 'the archive points at this ticket channel'
        : require('../panels/privacy').describe(readiness).join(' ');
      const hasMemberOverrides = readiness.reasons.some((item) => item.code === 'UNAUTHORIZED_MEMBER_CAN_VIEW');
      const correction = hasMemberOverrides
        ? ' For each named member, use /setup archive-access only if they should be able to read every saved transcript; otherwise remove that member’s View Channel override from the transcript archive in Discord. EREBUS will not change those permissions automatically.'
        : ' Fix the listed archive access issue in /setup archive-access or the Control Center, then close again.';
      throw new UserError(`The transcript archive is not ready, so the ticket stays open: ${why}${correction}`);
    }
    transcript = await buildTranscript(channel, ticket);
    archiveMessage = await archive.send({
      embeds: [embeds.log({
        title: `Ticket #${ticket.id} transcript`,
        fields: [
          { name: 'Opened by', value: `<@${ticket.opener_id}>`, inline: true },
          { name: 'Closed by', value: automatic ? 'Inactivity' : `<@${actorId}>`, inline: true },
          { name: 'Messages', value: String(transcript.messages), inline: true },
        ],
      })],
      files: [new AttachmentBuilder(Buffer.from(transcript.html, 'utf8'), { name: `erebus-ticket-${ticket.id}.html` })],
      allowedMentions: { parse: [] },
    });
    db().transaction(() => {
      db().prepare('UPDATE ticket_transcripts SET archive_channel_id = ?, archive_message_id = ? WHERE ticket_id = ?')
        .run(String(archive.id), String(archiveMessage.id), ticket.id);
      lifecycle.ticketEvent(db(), ticket, 'ticket.transcript.archived', {
        actorId, reason, prior: 'closing', next: 'closing', requestId, archiveMessageId: String(archiveMessage.id),
      });
    })();
    if (automatic && !await confirmInactiveBeforeDelete(guild, channel, ticket)) {
      await abandonClose(ticket, archiveMessage);
      return null;
    }
  } catch (error) {
    if (archiveMessage) {
      // Persist the provisional receipt independently so recovery can find and
      // remove it even if the audit/receipt transaction was the failing step.
      try {
        db().prepare(`UPDATE ticket_transcripts SET archive_channel_id = ?, archive_message_id = ? WHERE ticket_id = ?`)
          .run(String(archiveMessage.channelId || archiveMessage.channel?.id || ''), String(archiveMessage.id), ticket.id);
      } catch (receiptError) {
        logger.error(`Could not persist provisional archive receipt for ticket #${ticket.id}`, receiptError);
      }
    }
    const reopened = await abandonClose(ticket, archiveMessage, retryAt);
    if (!reopened) throw new UserError('A provisional transcript was posted but Discord would not remove it. The ticket is kept in recovery to prevent duplicate archive entries.');
    if (error instanceof UserError) throw error;
    logger.warn(`Ticket #${ticket.id} could not archive its transcript`, error);
    throw new UserError('The transcript could not be archived. The ticket remains open.');
  }

  try {
    await channel.delete(`EREBUS ticket #${ticket.id} closed; transcript archived`);
  } catch (error) {
    if (Number(error?.code) !== 10003) {
      const latest = await resolveTicketChannel(guild, ticket, { force: true });
      if (!latest.deleted) {
        if (latest.channel || Number(error?.code) === 50013) {
          await abandonClose(ticket, archiveMessage, retryAt);
          throw new UserError('Discord refused to remove the ticket channel. The ticket remains open.');
        }
        throw new UserError('Discord has yet to confirm whether the ticket channel was removed. EREBUS saved the transcript and will reconcile the ticket.');
      }
    }
  }

  if (!lifecycle.completeClose(db(), ticket.id, actorId, reason)) {
    throw new Error(`Ticket #${ticket.id} was removed with an archived transcript but its database state could not be finalized.`);
  }
  scheduler.cancel('support.ticket-sla', { ticketId: Number(ticket.id) });
  supportOps.sendTicketFeedbackPrompt(client, ticket).catch((error) => logger.warn(`Ticket #${ticket.id} feedback delivery failed`, error));
  audit.mirror(client, guild.id, 'ticket', embeds.log({
    title: `Ticket #${ticket.id} closed`,
    description: automatic ? 'The ticket closed after its inactivity warning.' : 'The ticket transcript was archived.',
  })).catch((error) => logger.warn(`Ticket #${ticket.id} closure log could not be sent`, error));
  return transcript;
}

async function finalizeTicketClose(interaction, ticket, { reason, requestId = null }) {
  assertTicketContext(interaction, ticket);
  await interaction.deferReply({ ephemeral: true });
  const { channel } = await resolveTicketChannel(interaction.guild, ticket);
  const transcript = await closeWithTranscript(interaction.client, interaction.guild, channel, ticket, {
    reason, requestId, actorId: String(interaction.user.id),
  });
  if (!transcript) throw new UserError('This request has already been answered or another person is closing the ticket.');
  await interaction.editReply({
    embeds: [embeds.success(`The ticket channel was removed. The archive holds a transcript of ${transcript.messages} messages.`,
      `Ticket #${ticket.id} closed`)],
  });
  await refreshTranscriptPanel(interaction.client, ticket.guild_id);
}

mod.select('ticket', 'priority', async ({ interaction, args }) => {
  const ticket = load(args[0]);
  assertStaff(interaction, ticket);
  const priority = interaction.values[0];
  if (!PRIORITIES.includes(priority)) throw new UserError('That ticket priority is not valid.');
  if (ticket.status !== 'open') throw new UserError('Reopen the ticket before changing its priority.');
  const dueAt = ticket.first_response_at ? ticket.sla_due_at : supportOps.slaDueAt(ticket.guild_id, priority);
  db().prepare('UPDATE tickets SET priority = ?, sla_due_at = ?, sla_alerted_at = NULL WHERE id = ?')
    .run(priority, dueAt, ticket.id);
  const updated = { ...ticket, priority, sla_due_at: dueAt, sla_alerted_at: null };
  if (!updated.first_response_at) supportOps.scheduleSla(updated);
  await updateTicketControl(interaction, updated);
});

async function changeParticipant(interaction, ticket, memberId, operation) {
  assertStaff(interaction, ticket);
  if (ticket.status !== 'open') throw new UserError('This ticket is already closing or closed.');
  if (!memberId || String(memberId) === String(ticket.opener_id)) throw new UserError('The ticket opener always has access.');
  const lock = `ticket-participant:${ticket.id}:${memberId}`;
  if (!registry.claim(lock, 60_000)) throw new UserError('Another change for this participant is in progress.');
  try {
    await interaction.deferReply({ ephemeral: true });
    const { channel } = await resolveTicketChannel(interaction.guild, ticket, { force: true });
    if (!channel?.permissionOverwrites) throw new UserError('The ticket channel is unavailable.');
    const database = db();
    const participant = database.prepare('SELECT * FROM ticket_participants WHERE ticket_id = ? AND user_id = ?')
      .get(ticket.id, memberId);
    if (operation === 'add') {
      if (participant) throw new UserError('That member already has added access to this ticket.');
      const member = await interaction.guild.members.fetch(memberId).catch(() => null);
      if (!member || member.user.bot) throw new UserError('Choose a current human member of this server.');
      const previous = captureParticipantOverwrite(channel, memberId);
      const grants = Object.fromEntries(Object.keys(PARTICIPANT_PERMISSION_FLAGS).map((name) => [name, true]));
      await channel.permissionOverwrites.edit(member, grants, { reason: `Added to EREBUS ticket #${ticket.id}` });
      try {
        const saved = database.prepare(`
          INSERT INTO ticket_participants (ticket_id, user_id, added_by, created_at, previous_overwrite)
          SELECT id, ?, ?, ?, ? FROM tickets WHERE id = ? AND status = 'open'
        `).run(memberId, interaction.user.id, Date.now(), JSON.stringify(previous), ticket.id).changes;
        if (!saved) throw new UserError('The ticket started closing before the participant was added.');
      } catch (error) {
        await restoreParticipantOverwrite(channel, memberId, previous, 'EREBUS could not save the participant')
          .catch((restoreError) => logger.error(`Could not restore ticket #${ticket.id} participant permissions`, restoreError));
        throw error;
      }
    } else {
      if (!participant) throw new UserError('That member is not recorded as an invited participant.');
      let previous;
      try { previous = JSON.parse(participant.previous_overwrite); } catch { /* Legacy row without a recoverable snapshot. */ }
      if (!previous || typeof previous.exists !== 'boolean') {
        throw new UserError('This access was added before EREBUS saved permission snapshots. Ask the owner to review the member’s overwrite in Discord.');
      }
      await restoreParticipantOverwrite(channel, memberId, previous, `Removed from EREBUS ticket #${ticket.id}`, { compare: true });
      database.prepare('DELETE FROM ticket_participants WHERE ticket_id = ? AND user_id = ?').run(ticket.id, memberId);
    }
    lifecycle.ticketEvent(database, ticket, `ticket.participant.${operation === 'add' ? 'added' : 'removed'}`, {
      actorId: interaction.user.id, participantId: memberId, prior: operation === 'add' ? 'absent' : 'invited',
      next: operation === 'add' ? 'invited' : 'absent',
    });
    return interaction.editReply({
      embeds: [embeds.success(operation === 'add' ? `<@${memberId}> now has participant access.`
        : `<@${memberId}>’s prior channel permissions were restored.`)],
    });
  } finally {
    registry.release(lock);
  }
}

mod.select('ticket', 'addParticipant', ({ interaction, args }) =>
  changeParticipant(interaction, load(args[0]), interaction.values[0], 'add'));
mod.select('ticket', 'removeParticipant', ({ interaction, args }) =>
  changeParticipant(interaction, load(args[0]), interaction.values[0], 'remove'));

mod.button('ticket', 'note', async ({ interaction, args }) => {
  const ticket = load(args[0]);
  assertStaff(interaction, ticket);
  const modal = new ModalBuilder()
    .setCustomId(interactions.cid('ticket', 'noteSubmit', ticket.id))
    .setTitle(`Internal note — #${ticket.id}`)
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('body').setLabel('Note for staff').setStyle(TextInputStyle.Paragraph).setMaxLength(900).setRequired(true),
    ));
  await interaction.showModal(modal);
});

mod.modal('ticket', 'noteSubmit', async ({ interaction, args, reply }) => {
  const ticket = load(args[0]);
  assertStaff(interaction, ticket);
  const body = interaction.fields.getTextInputValue('body').trim();
  if (!body) throw new UserError('The internal note cannot be empty.');
  db().prepare('INSERT INTO ticket_notes (ticket_id, author_id, body, created_at) VALUES (?, ?, ?, ?)')
    .run(ticket.id, interaction.user.id, body, Date.now());
  await reply({ embeds: [embeds.success(`Internal note saved for ticket #${ticket.id}. Members cannot see staff notes.`)] });
});

mod.button('ticket', 'transcript', async ({ interaction, args }) => {
  const ticket = load(args[0]);
  assertTicketContext(interaction, ticket);
  if (!canReadTicketArchive(interaction.member, interaction.guild)) throw new UserError('Ask the server owner for transcript archive access.');
  const channel = interaction.guild.channels.cache.get(ticket.channel_id);
  if (!channel) throw new UserError('That ticket channel is no longer available.');
  await interaction.deferReply({ ephemeral: true });
  const transcript = await buildTranscript(channel, ticket, { persist: false });
  await interaction.editReply({
    embeds: [embeds.success(`Transcript built from ${transcript.messages} messages.`, 'Transcript ready')],
    files: [new AttachmentBuilder(Buffer.from(transcript.html, 'utf8'), { name: `erebus-ticket-${ticket.id}.html` })],
  });
});

/** Fetch the configured private transcript archive channel, if any. */
async function ticketArchive(guild) {
  const archiveId = setting(guild.id, 'channels.ticketTranscripts', null);
  return archiveId ? await guild.channels.fetch(String(archiveId)).catch(() => null) : null;
}

/**
 * Shared archive safety check for staff closes and automatic closes: the
 * destination must be private and writable by the bot. The guild owner can
 * read the archive even when no other archive roles have been configured.
 */
/**
 * Is the transcript archive private and usable? Returns { ready, reasons }
 * where each reason names the exact problem (see panels/privacy.js).
 */
function archiveReadiness(guild, archive) {
  const result = require('../panels/privacy').validate(guild, archive, { purpose: 'archive' });
  return { ready: result.ok, reasons: result.reasons, notes: result.notes, unexpectedViewer: result.reasons.some((r) => /UNAUTHORIZED|EVERYONE|MEMBER_ROLE/.test(r.code)) };
}

/** Resolve a ticket channel; distinguishes a deleted channel from a transient API failure. */
async function resolveTicketChannel(guild, ticket, { force = false } = {}) {
  if (!guild) return { channel: null, deleted: false };
  let channel = force ? null : guild.channels.cache.get(String(ticket.channel_id)) || null;
  if (!channel) {
    try {
      channel = await guild.channels.fetch(String(ticket.channel_id), { force });
    } catch (error) {
      if (Number(error?.code) !== 10003) return { channel: null, deleted: false };
      return { channel: null, deleted: true };
    }
  }
  return { channel: channel?.isTextBased?.() ? channel : null, deleted: false };
}

function getSavedTranscript(guildId, ticketId) {
  const id = Number(ticketId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new UserError('That ticket reference is invalid.');
  const ticket = db().prepare('SELECT * FROM tickets WHERE id = ? AND guild_id = ?').get(id, String(guildId));
  if (!ticket) throw new UserError('That ticket does not exist in this server.');
  const transcript = db().prepare('SELECT html, messages, created_at FROM ticket_transcripts WHERE ticket_id = ?').get(id);
  if (!transcript) throw new UserError('No saved transcript is available for that ticket.');
  return { ticket, transcript };
}

/** Recover a close interrupted by a restart between transcript save and DB finalization. */
async function recoverClosing(client, guildId = null) {
  const pending = db().prepare(`SELECT * FROM tickets WHERE status = 'closing'
    AND (? IS NULL OR guild_id = ?) ORDER BY id`).all(guildId, guildId);
  let recovered = 0;
  for (const ticket of pending) {
    const guild = client.guilds.cache.get(String(ticket.guild_id));
    if (!guild) continue;

    const intent = lifecycle.closeIntent(ticket);
    if (intent && Date.now() - intent.startedAt < lifecycle.RETRY_MS) continue;
    const { channel, deleted } = await resolveTicketChannel(guild, ticket, { force: true });
    const archive = db().prepare(`SELECT archive_channel_id, archive_message_id FROM ticket_transcripts WHERE ticket_id = ?`).get(ticket.id);
    if (channel) {
      let destination = null;
      let destinationError = null;
      let message = null;
      let messageError = null;
      if (archive?.archive_message_id && archive.archive_channel_id) {
        try { destination = await guild.channels.fetch(String(archive.archive_channel_id), { force: true }); }
        catch (error) { destinationError = error; }
        if (destination) {
          try { message = await destination.messages.fetch({ message: String(archive.archive_message_id), force: true }); }
          catch (error) { messageError = error; }
        }
      }
      const receiptState = archiveReceiptState(archive, { destination, destinationError, message, messageError });
      if (receiptState === 'unknown') {
        logger.warn(`Ticket #${ticket.id} remains in closing recovery because its provisional archive cannot be verified.`);
        continue;
      }
      const reopened = await abandonClose(ticket, receiptState === 'present' ? message : null, null, archive?.archive_message_id);
      if (!reopened) continue;
      logger.warn(`Recovered ticket #${ticket.id}: its channel still exists, so it was reopened after provisional archive cleanup.`);
      recovered += 1;
      continue;
    }

    if (!deleted || !archive || (intent && !archive.archive_message_id)) continue;
    const completed = lifecycle.completeClose(
      db(),
      ticket.id,
      intent?.actorId || ticket.closed_by || 'system',
      intent?.reason || ticket.close_reason || 'Finalized after channel deletion during interrupted close',
      ticket.closed_at || Date.now(),
    );
    if (completed) {
      scheduler.cancel('support.ticket-sla', { ticketId: Number(ticket.id) });
      logger.info(`Recovered ticket #${ticket.id}: channel deletion confirmed and saved transcript retained.`);
      recovered += 1;
    }
  }
  return recovered;
}

// ---------------------------------------------------------------------------
// Inactivity auto-close
// ---------------------------------------------------------------------------

const INACTIVITY = Object.freeze({
  defaultWarningHours: 24,
  defaultCloseHours: 12,
  sweepMinutes: 1,
  maxHours: 336,
});

function inactivityRules(warningHours, closeHours) {
  return { warningHours, closeHours, warningMs: warningHours * 3_600_000, closeMs: closeHours * 3_600_000, enabled: warningHours > 0 };
}

function inactivityConfig(guildId, category = null) {
  const hours = (value, fallback, minimum) => {
    const raw = Number(value ?? fallback);
    return Number.isFinite(raw) ? Math.max(minimum, Math.min(INACTIVITY.maxHours, Math.round(raw))) : fallback;
  };
  const warning = hours(setting(guildId, 'ticket.inactivity.warningHours'), INACTIVITY.defaultWarningHours, 0);
  const close = hours(setting(guildId, 'ticket.inactivity.closeHours'), INACTIVITY.defaultCloseHours, 1);
  const types = setting(guildId, 'ticket.inactivity.byType', {}) || {};
  const overrides = Object.fromEntries(Object.entries(types).filter(([key, value]) => Object.hasOwn(LABELS, key) && value)
    .map(([key, value]) => [key, inactivityRules(hours(value.warningHours, warning, 0), hours(value.closeHours, close, 1))]));
  if (category) return overrides[category] || inactivityRules(warning, close);
  return { ...inactivityRules(warning, close), overrides };
}

function setInactivityConfig(guildId, { warningHours, closeHours, category = null }) {
  db().transaction(() => {
    if (category) {
      const types = setting(guildId, 'ticket.inactivity.byType', {}) || {};
      setSetting(guildId, 'ticket.inactivity.byType', { ...types, [category]: { warningHours, closeHours } });
    } else {
      setSetting(guildId, 'ticket.inactivity.warningHours', warningHours);
      setSetting(guildId, 'ticket.inactivity.closeHours', closeHours);
    }
  })();
  return inactivityConfig(guildId, category);
}

function setInactivityPause(ticket, pause, actorId, now = Date.now()) {
  return db().transaction(() => {
    const changed = db().prepare(`
      UPDATE tickets SET inactivity_paused = ?, inactivity_retry_at = NULL, inactivity_warned_at = NULL,
        inactivity_warning_message_id = NULL, last_activity_at = CASE WHEN ? = 0 THEN MAX(COALESCE(last_activity_at, created_at), ?) ELSE last_activity_at END
      WHERE id = ? AND status IN ('open', 'closing') AND inactivity_paused <> ?
    `).run(+pause, +pause, now, ticket.id, +pause).changes;
    if (changed) lifecycle.ticketEvent(db(), ticket, pause ? 'ticket.inactivity.paused' : 'ticket.inactivity.resumed', {
      actorId, prior: pause ? 'active' : 'paused', next: pause ? 'paused' : 'active', at: now,
    });
    return changed === 1;
  })();
}

function inactivityTargets(database, config, now = Date.now(), guildId = null) {
  const warn = [];
  const close = [];
  const durations = [config, ...Object.values(config.overrides || {})].filter((rule) => rule.enabled);
  if (!durations.length) return { warn, close };
  const cutoff = now - Math.min(...durations.map((rule) => rule.warningMs));
  const rows = database.prepare(`
    SELECT * FROM tickets WHERE status = 'open'
      AND (? IS NULL OR guild_id = ?) AND close_requested_at IS NULL AND inactivity_paused = 0
      AND (inactivity_retry_at IS NULL OR inactivity_retry_at <= ?)
      AND COALESCE(last_activity_at, created_at) <= ?
    ORDER BY COALESCE(last_activity_at, created_at), id
  `).all(guildId, guildId, now, cutoff);
  for (const ticket of rows) {
    const rule = config.overrides?.[ticket.category] || config;
    if (!rule.enabled) continue;
    const lastActivity = Number(ticket.last_activity_at ?? ticket.created_at);
    const idleMs = now - lastActivity;
    if (ticket.inactivity_warned_at === null || ticket.inactivity_warned_at <= lastActivity) {
      if (idleMs >= rule.warningMs) warn.push(ticket);
    } else if (now - Number(ticket.inactivity_warned_at) >= rule.closeMs) {
      close.push(ticket);
    }
  }
  return { warn, close };
}

async function confirmInactiveBeforeDelete(guild, channel, ticket) {
  const current = load(ticket.id);
  const last = Number(current.last_activity_at ?? current.created_at);
  // Also check Discord directly for messages not yet recorded by the gateway.
  const recent = await channel.messages.fetch({ limit: 100, cache: false });
  const activity = [...recent.values()].find((message) =>
    Number(message.createdTimestamp) > last && supportOps.ticketMessageActor(message, current));
  if (activity) {
    await supportOps.trackTicketMessage(activity);
    return false;
  }
  const rule = inactivityConfig(guild.id, ticket.category);
  return rule.enabled && lifecycle.canDeleteInactiveTicket(db(), ticket.id, ticket.inactivity_warned_at,
    Date.now(), rule.closeMs);
}

async function sweepInactivity(client, guildId) {
  const guild = client.guilds.cache.get(String(guildId));
  if (!guild) return { warned: 0, closed: 0 };
  await recoverClosing(client, guildId);
  const config = inactivityConfig(guildId);
  const targets = inactivityTargets(db(), config, Date.now(), String(guildId));
  let warned = 0;
  let closed = 0;

  for (const target of targets.warn) {
    const key = `ticket-inactivity-warning:${target.id}`;
    if (!registry.claim(key, 3 * 60_000)) continue;
    try {
      const { channel } = await resolveTicketChannel(guild, target);
      if (!channel) continue;
      const current = load(target.id);
      const rule = inactivityConfig(guildId, current.category);
      const last = Number(current.last_activity_at ?? current.created_at);
      if (!rule.enabled || current.status !== 'open' || current.close_requested_at || current.inactivity_paused
        || (current.inactivity_warned_at != null && current.inactivity_warned_at > last) || Date.now() - last < rule.warningMs) continue;
      const nonce = createHash('sha256').update(`erebus-warning:${current.id}:${last}`).digest('hex').slice(0, 24);
      const sentAt = Date.now();
      const deadline = sentAt + rule.closeMs;
      const when = `will close <t:${Math.floor(deadline / 1000)}:R> if no one replies`;
      const warning = await channel.send({
        embeds: [embeds.warning(
          `There has been no qualifying activity in this ticket for **${rule.warningHours} hours**. Reply in the ticket or select **I'm still here** within the next **${rule.closeHours} hours** to keep it open. Otherwise, EREBUS will archive the transcript and close the ticket.\n\n${when}.`,
          'Ticket inactivity reminder',
        )],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(interactions.cid('ticket', 'inactivityKeepAlive', current.id, sentAt))
            .setLabel("I'm still here")
            .setStyle(ButtonStyle.Success),
        )],
        allowedMentions: { parse: [], repliedUser: false },
        nonce,
        enforceNonce: true,
      });
      const saved = db().transaction(() => {
        const changed = db().prepare(`
          UPDATE tickets SET inactivity_warned_at = ?, inactivity_warning_message_id = ? WHERE id = ? AND status = 'open'
            AND close_requested_at IS NULL AND inactivity_paused = 0 AND COALESCE(last_activity_at, created_at) = ?
            AND (inactivity_warned_at IS NULL OR inactivity_warned_at <= ?)
        `).run(sentAt, String(warning.id), current.id, last, last).changes;
        if (changed) lifecycle.ticketEvent(db(), current, 'ticket.inactivity.warned', {
          actorId: 'system', prior: 'active', next: 'warned', at: sentAt, deadline, warningMessageId: String(warning.id),
        });
        return changed;
      })();
      if (saved) warned += 1;
      else await warning.delete().catch(() => {});
    } catch (error) {
      logger.warn(`Inactivity warning could not be delivered for ticket #${target.id}`, error);
    } finally {
      registry.release(key);
    }
  }

  for (const target of targets.close) {
    try {
      const { channel } = await resolveTicketChannel(guild, target);
      if (!channel) continue;
      const rule = inactivityConfig(guildId, target.category);
      if (!rule.enabled) continue;
      const transcript = await closeWithTranscript(client, guild, channel, target, {
        reason: `No qualifying activity for ${rule.warningHours + rule.closeHours} hours`,
        actorId: 'system',
        automatic: rule,
      });
      if (!transcript) continue;
      closed += 1;
      await refreshTranscriptPanel(client, guildId);
    } catch (error) {
      const retryAt = Date.now() + lifecycle.RETRY_MS;
      const waiting = db().prepare(`UPDATE tickets SET inactivity_retry_at = ?
        WHERE id = ? AND status = 'open' AND inactivity_warned_at = ?`)
        .run(retryAt, target.id, target.inactivity_warned_at).changes;
      logger.warn(`Automatic close could not finish for ticket #${target.id}`, error);
      if (waiting) {
        lifecycle.ticketEvent(db(), target, 'ticket.inactivity.retry', {
          actorId: 'system', reason: error instanceof UserError ? error.message : 'Archive or channel operation failed',
          prior: 'warned', next: 'warned', retryAt, outcome: 'retry_scheduled',
        });
        if (!target.inactivity_retry_at) await audit.mirror(client, guild.id, 'ticket', embeds.warning(
          `Ticket #${target.id} remains open. Check the transcript archive and ticket permissions. EREBUS will retry automatically.`,
          'Automatic close needs attention',
        )).catch(() => {});
      }
    }
  }
  return { warned, closed };
}

/** Refresh existing ticket panels in place after a release or a restart. */
async function syncOpenTicketPanels(client, guildId) {
  const rows = db().prepare(`SELECT * FROM tickets WHERE guild_id = ? AND status = 'open' AND message_id IS NOT NULL ORDER BY id ASC`).all(String(guildId));
  let updated = 0;
  for (const ticket of rows) {
    try {
      const channel = await client.channels.fetch(String(ticket.channel_id)).catch(() => null);
      if (!channel?.isTextBased?.()) continue;
      const panel = await channel.messages.fetch(String(ticket.message_id)).catch(() => null);
      if (!panel || panel.author?.id !== client.user.id) continue;
      const desired = ticketPanelEdit(ticket, panel);
      ui.assertValid(desired, `ticket #${ticket.id} session panel`);
      const current = componentFingerprint(panel.components || []);
      const wanted = componentFingerprint(desired.components || []);
      const isV2 = Boolean(Number(panel.flags?.bitfield ?? panel.flags ?? 0) & ui.FLAGS.IS_COMPONENTS_V2);
      if (isV2 && current === wanted) continue;
      await panel.edit(desired);
      updated += 1;
    } catch (error) {
      logger.warn(`Could not refresh ticket #${ticket.id} panel`, error);
    }
  }
  if (updated) logger.info(`Refreshed ${updated} open ticket panels for guild ${guildId}`);
  return updated;
}

/** Keep exactly one pending sweep job per guild; the handler reschedules itself. */
function ensureInactivitySweep(guildId) {
  scheduler.cancel('ticket.inactivity-sweep', { guildId: String(guildId) });
  return scheduler.schedule(
    'ticket.inactivity-sweep',
    Date.now() + INACTIVITY.sweepMinutes * 60_000,
    { guildId: String(guildId) },
    { guildId: String(guildId) },
  );
}

mod.job('ticket.inactivity-sweep', async ({ guildId }, { client }) => {
  try {
    await sweepInactivity(client, guildId);
  } finally {
    if (client.guilds.cache.has(String(guildId))) ensureInactivitySweep(guildId);
  }
});

function findOpenFor(guildId, userId) {
  return db()
    .prepare(`SELECT * FROM tickets WHERE guild_id = ? AND opener_id = ? AND status IN ('open', 'closing')`)
    .all(guildId, userId);
}

function transcriptHistory(guildId, status = 'all', limit = 15, offset = 0, openerId = null) {
  const safeStatus = ['all', 'open', 'closed'].includes(status) ? status : 'all';
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 15));
  const safeOffset = Math.max(0, Math.min(1_000_000, Number(offset) || 0));
  const opener = openerId ? String(openerId) : null;
  return db().prepare(`
    SELECT k.id, k.opener_id, k.category, k.subject, k.status, k.created_at, k.closed_at,
           t.messages, t.created_at AS transcript_created_at
    FROM tickets k
    LEFT JOIN ticket_transcripts t ON t.ticket_id = k.id
    WHERE k.guild_id = ? AND (? = 'all' OR k.status = ?) AND (? IS NULL OR k.opener_id = ?)
    ORDER BY k.id DESC
    LIMIT ? OFFSET ?
  `).all(String(guildId), safeStatus, safeStatus, opener, opener, safeLimit, safeOffset);
}

function transcriptCount(guildId, status = 'all', openerId = null) {
  const safeStatus = ['all', 'open', 'closed'].includes(status) ? status : 'all';
  const opener = openerId ? String(openerId) : null;
  return Number(db().prepare(`
    SELECT COUNT(*) AS n FROM tickets
    WHERE guild_id = ? AND (? = 'all' OR status = ?) AND (? IS NULL OR opener_id = ?)
  `).get(String(guildId), safeStatus, safeStatus, opener, opener).n || 0);
}

mod.button('ticket', 'archive', async ({ interaction }) => {
  if (!canReadTicketArchive(interaction.member, interaction.guild)) throw new UserError('Ask the server owner for transcript archive access.');
  const rows = transcriptHistory(interaction.guildId, 'all', 15);
  const description = rows.length ? rows.map((row) => {
    const archiveState = row.transcript_created_at ? `${row.messages} messages saved` : 'No transcript saved';
    return `**#${row.id} · ${LABELS[row.category] || row.category} · ${text.capitalize(row.status)}**\nOpened by <@${row.opener_id}> · ${archiveState}\n-# ${String(row.subject || 'No subject').slice(0, 100)}`;
  }).join('\n\n') : 'No ticket records have been created yet.';
  await interaction.reply({
    embeds: [embeds.info({ section: 'PRIVATE STAFF ARCHIVE', title: 'TICKET TRANSCRIPT INDEX', description, footerNote: 'Use /ticket transcript with a ticket number to retrieve its HTML file.' })],
    ephemeral: true,
    allowedMentions: { parse: [] },
  });
});

function stats(guildId) {
  const open = db().prepare(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status IN ('open', 'closing')`).get(guildId).n;
  const closed = db().prepare(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status = 'closed'`).get(guildId).n;
  return { open, closed };
}

function diagnostics(guild) {
  const database = db();
  const rows = database.prepare("SELECT * FROM tickets WHERE guild_id = ? AND status IN ('open', 'closing')").all(guild.id);
  const channelIds = new Set(rows.map((ticket) => ticket.channel_id));
  const openerCounts = new Map();
  for (const ticket of rows) openerCounts.set(ticket.opener_id, (openerCounts.get(ticket.opener_id) || 0) + 1);
  const categories = new Set(Object.keys(LABELS).map((key) => setting(guild.id, `ticket.categories.${key}`, null)).filter(Boolean).map(String));
  return {
    unresolvedChannels: rows.filter((ticket) => !guild.channels.cache.has(ticket.channel_id)).length,
    untrackedChannels: [...guild.channels.cache.values()].filter((channel) => categories.has(String(channel.parentId))
      && channel.type === ChannelType.GuildText && /^ticket-/.test(channel.name) && !channelIds.has(channel.id)).length,
    duplicateOpeners: [...openerCounts.values()].filter((count) => count > 1).length,
    failedNotices: database.prepare(`SELECT COUNT(*) AS n FROM ticket_close_requests
      WHERE guild_id = ? AND state = 'pending' AND notification_failed_at IS NOT NULL`).get(guild.id).n,
    closeRetries: rows.filter((ticket) => ticket.inactivity_retry_at).length,
  };
}

module.exports = {
  open, reopen, assign, transfer, build, showStaffControls, changeParticipant, currentTicket, closureReason, requestClosure, resolveClosure,
  closeRequestMessage, closeRequestCard, refreshCloseRequest, syncOpenTicketPanels, load, controls, promptClose, findOpenFor, stats, diagnostics,
  transcriptHistory, transcriptCount, LABELS, PRIORITIES, buildIntakeModal, buildTranscript,
  getSavedTranscript, recoverClosing, escapeHtml, captureParticipantOverwrite, restoreParticipantOverwrite,
  INACTIVITY, inactivityConfig, setInactivityConfig, setInactivityPause, inactivityTargets, sweepInactivity, ensureInactivitySweep,
  ticketArchive, archiveReadiness, resolveTicketChannel,
};

mod.onReady(async (client) => {
  await recoverClosing(client).catch((error) => require('../core/logger').warn('Ticket close recovery failed', error));
  for (const guildId of client.guilds.cache.keys()) {
    await syncOpenTicketPanels(client, guildId).catch((error) => require('../core/logger').warn(`Open ticket panel reconciliation failed for ${guildId}`, error));
    ensureInactivitySweep(guildId);
  }
}, { label: 'tickets:recover', order: 40 });

module.exports.manifest = mod.manifest;
