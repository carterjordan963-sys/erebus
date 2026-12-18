'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('panel banners reuse the existing monochrome artwork when a server opts in', () => {
  const { BANNERS } = require('../src/panels/definitions');
  for (const [key, banner] of [
    ['rules', 'information'],
    ['purchase', 'partnerships'],
    ['vouches', 'reviews'],
    ['ticketTranscripts', 'support'],
    ['staff', 'member'],
  ]) {
    assert.equal(BANNERS[key], banner, `${key} should use ${banner}.jpg`);
  }
  for (const name of ['information.jpg', 'partnerships.jpg', 'reviews.jpg', 'support.jpg', 'member.jpg']) {
    assert.ok(fs.existsSync(path.join(root, 'assets/banners', name)), `Missing original banner: ${name}`);
  }
});

test('staff and transcript panels are refused in publicly visible channels', () => {
  const definitions = require('../src/panels/definitions');
  assert.equal(definitions.staff.privacy, 'staff');
  assert.equal(definitions.ticketTranscripts.privacy, 'archive');
  const reconciler = read('src/panels/reconciler.js');
  assert.match(reconciler, /PRIVACY_VALIDATION_FAILED/);
  const service = read('src/services/panels.js');
  assert.ok(service.includes('function isPrivateStaffChannel'));
  const commands = read('src/commands/panels.js');
  assert.ok(commands.includes('privacy.validate(guild, channel, { purpose: definition.privacy })'));
});

test('ticket transcript history supports paginated access to all ticket records', () => {
  const system = read('src/systems/tickets.js');
  assert.ok(system.includes("function transcriptHistory(guildId, status = 'all', limit = 15, offset = 0, openerId = null)"));
  assert.ok(system.includes('LIMIT ? OFFSET ?'));
  assert.ok(system.includes("function transcriptCount(guildId, status = 'all', openerId = null)"));
  const command = read('src/commands/ticket.js');
  assert.ok(command.includes("setName('page')"));
  assert.ok(command.includes("setName('member')"));
  assert.ok(command.includes('tickets.transcriptCount'));
});

test('staff commands are runtime-authorized and visible to configured staff roles', () => {
  const command = read('src/commands/staff.js');
  assert.ok(command.includes("guard(interaction, sub === 'transcripts' ? 'user' : 'staff')"));
  assert.match(command, /canReadTicketArchive\(interaction\.member, interaction\.guild\)/);
  assert.ok(!command.includes('setDefaultMemberPermissions(0)'));
  for (const subcommand of ['dashboard', 'member', 'tickets', 'transcripts', 'pending', 'note', 'notes', 'logs']) {
    assert.ok(command.includes(`setName('${subcommand}')`), `Missing /staff ${subcommand}`);
  }
});

test('purchase status defaults down and only exposes the link when available', () => {
  const content = read('src/panels/definitions.js');
  assert.ok(content.includes("setting(guildId, 'purchase.status', 'temporarily_down')"));
  assert.ok(content.includes("const open = stateKey === 'available';"));
  assert.ok(content.includes("open && /^https:\\/\\//i.test(url)"));
  for (const status of ['available', 'temporarily_down', 'maintenance', 'coming_soon', 'sold_out']) {
    assert.ok(content.includes(`${status}:`), `Missing purchase state: ${status}`);
  }
  const command = read('src/commands/purchase.js');
  assert.ok(command.includes("setName('status')"));
});

test('guided setup binds the detected purchase channel to the current purchase panel key', () => {
  const setup = read('src/systems/setup.js');
  assert.ok(setup.includes("purchase: ['purchases', 'orders', 'buying', 'how-to-buy', 'redeem-order']"));
  assert.ok(setup.includes("key === 'purchase' ? setting(guild.id, 'channels.purchases', null) : null"));
  assert.ok(setup.includes("if (item.kind === 'purchases')"));
  const control = read('src/systems/controlSections.js');
  assert.ok(control.includes("['purchase', 'Purchase center']"));
});


test('private archive panels are allowed to be owner-only when no staff role exists', () => {
  // 6.0 moved this rule into the privacy validator (src/panels/privacy.js), which counts the
  // server owner and owner-tier roles as valid readers; tests/platform.test.js exercises it.
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'panels', 'privacy.js'), 'utf8');
  assert.match(source, /authz\.roleIds\(guild\.id, 'owner'\)/);
  assert.match(source, /String\(guild\.ownerId\)/);
});
