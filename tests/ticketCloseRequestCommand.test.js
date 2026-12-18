'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, Collection, PermissionsBitField, PermissionFlagsBits } = require('discord.js');
const { connect, close, db, migrate } = require('../src/db/connection');
const { setSetting } = require('../src/services/permissions');
const { handlers } = require('../src/core/interactions');
const registry = require('../src/core/registry');
const path = require('node:path');
const ticketCommand = require('../src/commands/ticket');
const requestCommand = require('../src/commands/request');
const tickets = require('../src/systems/tickets');
const lifecycle = require('../src/systems/ticketLifecycle');
const support = require('../src/systems/support');

const ID = {
  guild: String(10n ** 17n + 72_000n), opener: String(10n ** 17n + 73_000n), other: String(10n ** 17n + 74_000n),
  staff: String(10n ** 17n + 75_000n), moderator: String(10n ** 17n + 76_000n), owner: String(10n ** 17n + 77_000n),
  supportRole: String(10n ** 17n + 78_000n), modRole: String(10n ** 17n + 79_000n), bot: String(10n ** 17n + 80_000n),
  ticket: String(10n ** 17n + 81_000n), archive: String(10n ** 17n + 82_000n),
};
const HOUR = 3_600_000;

test.beforeEach(() => { connect(':memory:'); migrate(); });
test.afterEach(() => close());

function fixture({ idleHours = 0, category = 'general' } = {}) {
  const supportRole = { id: ID.supportRole, name: 'EREBUS | Support' };
  const moderatorRole = { id: ID.modRole, name: 'EREBUS | Moderator' };
  const everyone = { id: ID.guild, name: '@everyone' };
  const roles = new Map([supportRole, moderatorRole, everyone].map((role) => [role.id, role]));
  const channels = new Map();
  const events = [];
  const guild = {
    id: ID.guild, ownerId: ID.owner, roles: { cache: roles, everyone },
    members: { cache: new Map(), me: { id: ID.bot } },
    channels: { cache: channels, fetch: async (id) => {
      if (!channels.has(id)) throw Object.assign(new Error('Unknown channel'), { code: 10003 });
      return channels.get(id);
    } },
  };
  const client = { user: { id: ID.bot }, guilds: { cache: new Map([[ID.guild, guild]]) },
    channels: guild.channels, users: { fetch: async () => null } };
  const makeMember = (id, role = null) => {
    const user = { id, tag: `actor-${id}`, bot: false };
    const member = { id, user, guild, permissions: new PermissionsBitField(0n),
      roles: { cache: new Map(role ? [[role.id, role]] : []) } };
    guild.members.cache.set(id, member);
    return member;
  };
  const opener = makeMember(ID.opener);
  const other = makeMember(ID.other);
  const staff = makeMember(ID.staff, supportRole);
  const moderator = makeMember(ID.moderator, moderatorRole);
  const owner = makeMember(ID.owner);
  let nextId = (10n ** 17n + 83_000n);

  const makeChannel = (id, label) => {
    const posted = new Collection();
    const history = new Collection();
    const channel = {
      id, client, guild, guildId: guild.id, type: ChannelType.GuildText,
      isTextBased: () => true,
      permissionsFor: (subject) => new PermissionsBitField(subject?.id === ID.guild ? 0n : PermissionsBitField.All),
      posted, history,
      async send(payload) {
        events.push([label, payload]);
        if (channel.failSend) throw new Error('Simulated upload failure');
        const messageId = String(nextId++);
        const message = {
          id: messageId, author: client.user, createdTimestamp: Date.now(), payload,
          async edit(body) { message.payload = body; return message; },
          async delete() { posted.delete(messageId); },
        };
        posted.set(messageId, message);
        return message;
      },
      async delete() {
        events.push(['delete', id]);
        channels.delete(id);
      },
      messages: {
        async fetch(query) {
          if (query?.limit) return new Collection(history);
          const message = posted.get(String(query?.message || query));
          if (!message) throw Object.assign(new Error('Unknown message'), { code: 10008 });
          return message;
        },
      },
    };
    channels.set(id, channel);
    return channel;
  };
  const channel = makeChannel(ID.ticket, 'ticket');
  const archive = makeChannel(ID.archive, 'archive');
  setSetting(ID.guild, 'channels.ticketTranscripts', ID.archive);
  // 6.0 grants staff access by role ID; startup converts these 5.x role names once.
  require('../src/security/authz').migrateLegacyRoles(guild);
  const createdAt = Date.now() - idleHours * HOUR;
  db().prepare(`
    INSERT INTO tickets (id, guild_id, channel_id, opener_id, category, status, created_at, last_activity_at)
    VALUES (1, ?, ?, ?, ?, 'open', ?, ?)
  `).run(ID.guild, ID.ticket, ID.opener, category, createdAt, createdAt);

  const input = (member, subcommand, reason = null) => ({
    guild, guildId: guild.id, client, channel, channelId: channel.id, member, user: member.user,
    options: { getSubcommand: () => subcommand, getString: () => reason },
    async deferReply() { this.deferred = true; },
    async editReply(payload) { this.response = payload; return payload; },
  });
  const human = (member, extra = {}) => ({
    id: String(nextId++), guild, client, channel, channelId: channel.id, author: member.user, member,
    content: 'Still need help', createdTimestamp: Date.now(), ...extra,
  });
  return { guild, client, channel, archive, events, opener, other, staff, moderator, owner, input, human };
}

test('required slash commands and the legacy staff path are published', () => {
  registry.loadDirectory(path.resolve(__dirname, '../src/commands'));
  const published = registry.payload();
  const command = published.find((entry) => entry.name === 'ticket');
  for (const sub of ['close-request', 'close-cancel', 'close-approve', 'close-deny']) {
    assert.ok(command.options.some((option) => option.name === sub));
  }
  assert.ok(published.find((entry) => entry.name === 'request').options.some((option) => option.name === 'close'));
});

test('ticket close-request is staff-initiated and creates a no-ping customer decision', async () => {
  const f = fixture();
  await assert.rejects(ticketCommand.execute({ interaction: f.input(f.opener, 'close-request') }), /staff/i);
  await ticketCommand.execute({ interaction: f.input(f.staff, 'close-request', 'The issue appears resolved') });
  const request = lifecycle.activeRequest(db(), 1);
  assert.equal(request.direction, 'staff');
  assert.equal(request.requester_id, ID.staff);
  assert.equal(f.channel.posted.size, 1);
  const message = f.channel.posted.get(request.message_id);
  assert.deepEqual(message.payload.allowedMentions, { parse: [], repliedUser: false });
  const rendered = JSON.stringify(message.payload.components);
  assert.match(rendered, /Yes, close ticket/);
  assert.match(rendered, /No, keep open/);
  assert.doesNotMatch(rendered, new RegExp(ID.opener));
  assert.deepEqual(require('../src/security/policies').forCommand('ticket', 'close-request'), 'staff');
});

test('concurrent staff requests post one notification and only the requesting staff member can withdraw it', async () => {
  const f = fixture();
  await Promise.all([1, 2].map(() => ticketCommand.execute({ interaction: f.input(f.staff, 'close-request', 'Resolved') })));
  const active = lifecycle.activeRequest(db(), 1);
  assert.equal(active.direction, 'staff');
  assert.equal(f.channel.posted.size, 1);
  assert.deepEqual(f.channel.posted.first().payload.allowedMentions, { parse: [], repliedUser: false });
  await assert.rejects(ticketCommand.execute({ interaction: f.input(f.other, 'close-cancel') }), /person who made/i);
  await ticketCommand.execute({ interaction: f.input(f.staff, 'close-cancel', 'Customer needs more time') });
  assert.equal(lifecycle.activeRequest(db(), 1), undefined);
  assert.deepEqual(
    { ...db().prepare('SELECT state, resolved_by, resolution_reason FROM ticket_close_requests WHERE id = ?').get(active.id) },
    { state: 'cancelled', resolved_by: ID.staff, resolution_reason: 'Customer needs more time' },
  );
  assert.match(JSON.stringify(f.channel.posted.first().payload.components), /withdrawn/i);
});

test('notification errors retain a pending staff proposal and repeating the command retries delivery', async () => {
  const f = fixture();
  f.channel.failSend = true;
  await ticketCommand.execute({ interaction: f.input(f.staff, 'close-request') });
  const before = lifecycle.activeRequest(db(), 1);
  assert.ok(before.notification_failed_at);
  assert.equal(before.message_id, null);
  f.channel.failSend = false;
  await ticketCommand.execute({ interaction: f.input(f.staff, 'close-request') });
  const after = lifecycle.activeRequest(db(), 1);
  assert.equal(after.id, before.id);
  assert.equal(after.notification_failed_at, null);
  assert.ok(f.channel.posted.has(after.message_id));
});

test('queue denial records the reason and leaves the channel and ticket open', async () => {
  const f = fixture();
  await tickets.requestClosure(f.input(f.opener, 'legacy'), tickets.currentTicket(f.input(f.opener, 'legacy')), 'member', null);
  await assert.rejects(ticketCommand.execute({ interaction: f.input(f.moderator, 'close-deny', 'Needs more detail') }), /closure access/i);
  await assert.rejects(ticketCommand.execute({ interaction: f.input(f.staff, 'close-deny', ' ') }), /enter a reason/i);
  await ticketCommand.execute({ interaction: f.input(f.staff, 'close-deny', 'Waiting for the other team') });
  assert.equal(tickets.load(1).status, 'open');
  assert.equal(db().prepare('SELECT state FROM ticket_close_requests').get().state, 'denied');
  assert.equal(f.events.some(([name]) => name === 'delete'), false);
});

test('approval saves and archives the transcript before deleting the ticket channel', async () => {
  const f = fixture();
  const human = f.human(f.opener, { content: '<script>unsafe</script>', embeds: [{ title: 'Support note' }] });
  f.channel.history.set(human.id, human);
  await tickets.requestClosure(f.input(f.opener, 'legacy'), tickets.currentTicket(f.input(f.opener, 'legacy')), 'member', null);
  await ticketCommand.execute({ interaction: f.input(f.staff, 'close-approve') });
  const record = tickets.load(1);
  assert.equal(record.status, 'closed');
  assert.equal(record.close_requested_at, null);
  assert.deepEqual(f.events.map(([name]) => name).slice(0, 4), ['ticket', 'archive', 'delete', 'archive']);
  const transcript = db().prepare('SELECT * FROM ticket_transcripts WHERE ticket_id = 1').get();
  assert.match(transcript.html, /&lt;script&gt;unsafe/);
  assert.match(transcript.html, /Support note/);
  assert.ok(transcript.archive_channel_id && transcript.archive_message_id);
  assert.equal(db().prepare('SELECT state FROM ticket_close_requests').get().state, 'approved');
  assert.ok(db().prepare('SELECT detail FROM audit_log').all().some(({ detail }) => JSON.parse(detail).action === 'ticket.closed.manual'));
});

test('failed transcript upload leaves the request pending for a later approval', async () => {
  const f = fixture();
  f.archive.failSend = true;
  await tickets.requestClosure(f.input(f.opener, 'legacy'), tickets.currentTicket(f.input(f.opener, 'legacy')), 'member', null);
  await assert.rejects(ticketCommand.execute({ interaction: f.input(f.staff, 'close-approve') }), /could not be archived/i);
  assert.equal(tickets.load(1).status, 'open');
  assert.equal(lifecycle.activeRequest(db(), 1).state, 'pending');
  assert.equal(f.events.some(([name]) => name === 'delete'), false);
  f.archive.failSend = false;
  await ticketCommand.execute({ interaction: f.input(f.staff, 'close-approve') });
  assert.equal(tickets.load(1).status, 'closed');
});

test('staff proposal does not ping the customer and its buttons are bound to one request and one message', async () => {
  const f = fixture();
  await requestCommand.execute({ interaction: f.input(f.staff, 'close', 'Fixed') });
  const openRequest = lifecycle.activeRequest(db(), 1);
  const message = f.channel.posted.get(openRequest.message_id);
  assert.deepEqual(message.payload.allowedMentions, { parse: [], repliedUser: false });
  assert.doesNotMatch(JSON.stringify(message.payload.components), new RegExp(ID.opener));
  require('./helpers/runtime').mountOnce();
  const handler = handlers.get('button:ticket:closureDeny');
  await assert.rejects(handler({ interaction: { ...f.input(f.opener), message: { id: 'stale' } }, args: [1, openRequest.id] }), /expired/i);
  await assert.rejects(handler({ interaction: { ...f.input(f.other), message }, args: [1, openRequest.id] }), /invited participant/i);
  await handler({ interaction: { ...f.input(f.opener), message }, args: [1] });
  assert.equal(tickets.load(1).status, 'open');
  assert.equal(db().prepare('SELECT state FROM ticket_close_requests').get().state, 'denied');
});

test('a human staff follow-up withdraws the legacy proposal, while bots and unauthorized humans leave the timer alone', async () => {
  const f = fixture({ idleHours: 2 });
  await requestCommand.execute({ interaction: f.input(f.staff, 'close') });
  const previous = tickets.load(1).last_activity_at;
  await support.trackTicketMessage(f.human(f.other));
  await support.trackTicketMessage(f.human(f.staff, { author: { id: ID.staff, bot: true } }));
  await support.trackTicketMessage(f.human(f.staff, { system: true }));
  assert.equal(tickets.load(1).last_activity_at, previous);
  assert.equal(lifecycle.activeRequest(db(), 1).state, 'pending');
  await support.trackTicketMessage(f.human(f.staff));
  assert.ok(tickets.load(1).last_activity_at > previous);
  assert.equal(db().prepare('SELECT state FROM ticket_close_requests').get().state, 'cancelled');
});

test('inactivity warns after 24 hours and a reply inside the 12-hour window keeps the ticket open', async (t) => {
  const date = Date.UTC(2026, 0, 1) + 24 * HOUR;
  t.mock.timers.enable({ apis: ['Date'], now: date });
  const f = fixture({ idleHours: 24 });
  assert.deepEqual(await tickets.sweepInactivity(f.client, ID.guild), { warned: 1, closed: 0 });
  const warning = f.channel.posted.first();
  assert.match(warning.payload.embeds[0].data.description, /24 hours/);
  assert.match(warning.payload.embeds[0].data.description, /12 hours/);
  assert.match(JSON.stringify(warning.payload.components), /I'm still here/);
  t.mock.timers.setTime(date + 11 * HOUR);
  assert.deepEqual(await tickets.sweepInactivity(f.client, ID.guild), { warned: 0, closed: 0 });
  t.mock.timers.setTime(date + 12 * HOUR);
  const send = f.archive.send.bind(f.archive);
  f.archive.send = async (payload) => {
    const message = await send(payload);
    await support.trackTicketMessage(f.human(f.opener));
    return message;
  };
  assert.deepEqual(await tickets.sweepInactivity(f.client, ID.guild), { warned: 0, closed: 0 });
  assert.equal(tickets.load(1).status, 'open');
  assert.equal(tickets.load(1).inactivity_warned_at, null);
  assert.equal(f.events.some(([name]) => name === 'delete'), false);
});

test('the inactivity reminder button restarts the timer for the opener', async (t) => {
  const date = Date.UTC(2026, 0, 3) + 24 * HOUR;
  t.mock.timers.enable({ apis: ['Date'], now: date });
  const f = fixture({ idleHours: 24 });
  await tickets.sweepInactivity(f.client, ID.guild);
  const warnedAt = tickets.load(1).inactivity_warned_at;
  require('./helpers/runtime').mountOnce();
  const handler = handlers.get('button:ticket:inactivityKeepAlive');
  t.mock.timers.setTime(date + 60_000);
  const interaction = f.input(f.opener, 'unused');
  interaction.update = async (payload) => { interaction.updated = payload; return payload; };
  await handler({ interaction, args: ['1', String(warnedAt)] });
  const ticket = tickets.load(1);
  assert.ok(ticket.last_activity_at > warnedAt);
  assert.equal(ticket.inactivity_warned_at, null);
  assert.equal(interaction.updated.components.length, 0);
  assert.match(interaction.updated.embeds[0].data.description, /stay open/i);
});

test('a quiet warned ticket closes after the full 24-hour plus 12-hour window', async (t) => {
  const date = Date.UTC(2026, 0, 2);
  t.mock.timers.enable({ apis: ['Date'], now: date });
  const f = fixture({ idleHours: 36 });
  db().prepare('UPDATE tickets SET inactivity_warned_at = ? WHERE id = 1').run(date - 12 * HOUR - 30_000);
  assert.deepEqual(await tickets.sweepInactivity(f.client, ID.guild), { warned: 0, closed: 1 });
  assert.equal(tickets.load(1).status, 'closed');
  assert.deepEqual(f.events.map(([name]) => name).slice(0, 2), ['archive', 'delete']);
});

test('inactivity policy defaults are 24 hours plus a 12-hour response window', () => {
  const policy = tickets.inactivityConfig(ID.guild);
  assert.equal(policy.warningHours, 24);
  assert.equal(policy.closeHours, 12);
});
