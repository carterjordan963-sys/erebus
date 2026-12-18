'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'systems', 'tickets.js'), 'utf8');

test('staff-initiated closure requests are decided by the ticket opener, not by a member request button', () => {
  // 6.0.4 changed the workflow: staff run /ticket close-request and the opener answers
  // with Yes/No in the ticket. The member-facing card therefore carries no staff controls,
  // and only an opener's legacy member-originated request keeps a withdraw control.
  assert.match(source, /function memberControls\(ticket\)/);
  assert.match(source, /controls: memberControls\(ticket\)/);
  const memberBlock = source.slice(source.indexOf('function memberControls(ticket)'), source.indexOf('function hasAttachment'));
  assert.doesNotMatch(memberBlock, /requestClose/, 'the member card does not start closure requests');
  assert.match(memberBlock, /request\?\.direction === 'member'[\s\S]*?cancelCloseRequest/,
    'the legacy withdraw control stays, limited to member-originated requests');
  const buildBlock = source.slice(source.indexOf('function build(ticket'), source.indexOf('function assertTicketGuild'));
  assert.doesNotMatch(buildBlock, /controls\(ticket\)/, 'staff controls remain in the ephemeral staff panel only');
});

test('member closure request and withdrawal controls execute the real ticket workflow', () => {
  assert.match(source, /mod\.button\('ticket', 'requestClose',[\s\S]*?requestClosure\(interaction, ticket, 'member', null\)/);
  assert.match(source, /mod\.button\('ticket', 'cancelCloseRequest',[\s\S]*?resolveClosure\(interaction, ticket, 'cancelled'/);
  assert.doesNotMatch(source, /Request ticket closure[\s\S]*?Use `\/ticket close-request`/);
});
