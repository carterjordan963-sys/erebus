 'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const setup = read('src/systems/setup.js');
const tickets = read('src/systems/tickets.js');
const panels = read('src/panels/definitions.js');
const vouches = read('src/systems/vouches.js');

test('the member-facing ticket flow is one selector in the existing tickets panel', () => {
  assert.match(panels, /ui\.select\(cid\('ticket', 'open'\), 'What do you need help with\?', TICKET_CATEGORIES\)/);
  assert.match(panels, /ui\.button\(cid\('support', 'faq'\), '(?:Quick answers|Help articles)'/);
  assert.equal((panels.match(/cid\('ticket', 'open'\)/g) || []).length, 1, 'only one public ticket selector is defined');
  assert.match(setup, /support: \['tickets', 'open-ticket', 'support-panel', 'ticket-panel'\]/);
  assert.match(setup, /ONE PUBLIC TICKET PANEL/);
  assert.doesNotMatch(setup, /async function ensureTicketCategoryEntryChannel/);
  assert.doesNotMatch(setup, /Every ticket type gets a visible, read-only entry channel/);
});

test('ticket queue categories are private to configured staff and administrators', () => {
  assert.match(setup, /hide ticket queues from @everyone/);
  assert.match(setup, /hide ticket queues from Member/);
  assert.match(setup, /ViewChannel: false, ReadMessageHistory: false/);
  assert.match(setup, /allow: \[PermissionFlagsBits\.ViewChannel, PermissionFlagsBits\.SendMessages, PermissionFlagsBits\.ReadMessageHistory/);
  assert.match(tickets, /isPrivateRoute.*[\s\S]*?ViewChannel\) === false/);
});

test('ticket routing rejects stale category IDs and validates the exact requested route', () => {
  assert.match(setup, /!savedBelongsToAnotherType/);
  assert.match(tickets, /mappedToAnotherQueue/);
  assert.match(tickets, /normalize\(channel\.name\) === canonical/);
  assert.match(tickets, /channel\.setParent\(parent, \{[\s\S]*?lockPermissions: false/);
  assert.match(tickets, /Discord did not confirm the ticket route and private access/);
});

test('legacy per-category ticket panels are retired without deleting their channels', () => {
  assert.match(setup, /async function retireLegacyTicketEntryChannels/);
  assert.match(setup, /message\.author\?\.id === client\.user\.id/);
  assert.match(setup, /customIds\.includes\(`e3:ticket:openType:\$\{ticketType\}`\)/);
  assert.match(setup, /plan\.changes\.privateChannels\.push\(\{ channelId: channel\.id/);
  assert.match(setup, /clearSetting\(guild\.id, `ticket\.categoryEntryChannels\.\$\{entry\.ticketType\}`\)/);
  assert.doesNotMatch(setup, /await channel\.delete\([^\n]*legacy ticket entry/);
});

test('verification checks staff-only queue privacy and the one public support selector', () => {
  assert.match(setup, /async function verifyProvisionedSetup/);
  assert.match(setup, /permission\(category, guild\.roles\.everyone, PermissionFlagsBits\.ViewChannel\) !== false/);
  assert.match(setup, /single public ticket selector is missing/);
  assert.match(setup, /singleSelectorReady/);
  assert.match(setup, /vouchPanelReady/);
});

test('setup provisions a private staff center in addition to review and transcript destinations', () => {
  assert.match(setup, /staff: \['staff-center', 'staff', 'team-hub', 'mod-hub'\]/);
  assert.match(setup, /staff: \{ name: 'staff-center', private: true \}/);
  assert.match(setup, /Only missing core EREBUS destinations/);
});

test('vouch panel payload does not pass symbol glyphs as custom Discord emoji objects', () => {
  assert.match(panels, /key: 'vouches',[\s\S]*?version: DEFINITION_VERSION/);
  assert.doesNotMatch(panels, /emoji: \{ name: '[★↗]' \}/);
  assert.match(panels, /ui\.button\(cid\('vouch', 'open'\), 'Write a review', 1\)/);
  assert.match(vouches, /\[1, 2, 3, 4, 5\]\.map/);
  assert.match(vouches, /CHOOSE A STAR RATING/);
});

test('ticket status reports staff-only queues and the single public selector', () => {
  const command = read('src/commands/ticket.js');
  assert.match(command, /staff-only ticket queues/);
  assert.match(command, /Public selector/);
  assert.doesNotMatch(command, /ticket\.categoryEntryChannels/);
});
