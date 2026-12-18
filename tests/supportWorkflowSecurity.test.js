'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('suggestion staff actions are scoped to the current guild', () => {
  const system = read('src/systems/suggestions.js');
  const command = read('src/commands/suggestion.js');
  assert.match(system, /SELECT \* FROM suggestions WHERE guild_id = \? AND id = \?/);
  assert.match(system, /UPDATE suggestions SET status = \?, staff_response = COALESCE\(\?, staff_response\) WHERE guild_id = \? AND id = \?/);
  assert.match(command, /setStatus\(client, interaction\.guild\.id/);
});

test('application review buttons must belong to the current guild and original review message', () => {
  const system = read('src/systems/applications.js');
  assert.match(system, /WHERE guild_id = \? AND id = \? AND channel_id = \?/);
  assert.match(system, /row\.message_id.*interaction\.message\?\.id/);
});

test('bot-authored saved replies satisfy the first-response SLA and cancel the timer', () => {
  const support = read('src/systems/support.js');
  const command = read('src/commands/support.js');
  assert.match(support, /function recordStaffResponse\(ticketId, staffId/);
  assert.match(support, /first_response_at = COALESCE\(first_response_at, \?\)/);
  assert.match(support, /scheduler\.cancel\('support\.ticket-sla', \{ ticketId: Number\(ticket\.id\) \}\)/);
  assert.match(command, /support\.recordStaffResponse\(ticket\.id, interaction\.user\.id\)/);
});

test('support macros and FAQ actions do not allow accidental mentions', () => {
  const support = read('src/commands/support.js');
  assert.match(support, /allowedMentions: \{ parse: \[\] \}/);
  assert.match(support, /faq-add/);
  assert.match(support, /macro-add/);
  assert.match(support, /metrics/);
  assert.match(support, /sla/);
});
