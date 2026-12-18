'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ui = require('../src/services/components');
const roleIcons = require('../src/services/roleIcons');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
const start = source.indexOf('function compactRoleMentions(');
const end = source.indexOf('\nfunction trackedRoleOverwriteIds', start);
assert.ok(start >= 0 && end > start, 'setup preview implementation is present');

function loadPreview() {
  const context = vm.createContext({
    normalisePlan: (plan) => plan,
    ui,
    interactions: { cid: (...parts) => parts.join(':') },
    roleIcons,
  });
  vm.runInContext(`${source.slice(start, end)}\nthis.previewMessages = previewMessages;`, context);
  return context.previewMessages;
}

function largePlan() {
  const channelId = (n) => String((10n ** 17n + 71_000n) + BigInt(n));
  return {
    guildId: channelId(1),
    channels: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`channel-${i}`, channelId(i + 2)])),
    ticketCategories: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`category-${i}`, { name: `TICKETS • ${'X'.repeat(80)} ${i}`, create: true }])),
    memberRole: { name: 'Member' },
    adminRoles: { ids: Array.from({ length: 240 }, (_, i) => channelId(i + 300)) },
    staffRoles: { ids: Array.from({ length: 240 }, (_, i) => channelId(i + 600)) },
    logChannel: { name: 'server-logs' },
    changes: {
      channelBindings: Array.from({ length: 240 }, (_, i) => ({ key: `destination-${'x'.repeat(75)}-${i}`, id: channelId(i + 1000) })),
      ticketCategories: [],
      publicChannels: Array.from({ length: 240 }, (_, i) => ({ channelId: channelId(i + 2000), sendMessages: i % 2 === 0 })),
      voiceChannels: Array.from({ length: 240 }, (_, i) => ({ channelId: channelId(i + 3000) })),
      privateChannels: Array.from({ length: 240 }, (_, i) => ({ channelId: channelId(i + 4000) })),
      paymentChannels: Array.from({ length: 240 }, (_, i) => ({ channelId: channelId(i + 5000) })),
      restrictedStaffRoles: [],
      clientCategories: Array.from({ length: 240 }, (_, i) => ({ name: `Customer ${i} ${'C'.repeat(80)}` })),
      missingDestinations: Array.from({ length: 240 }, (_, i) => `missing-${i}-${'m'.repeat(70)}`),
      createChannels: Array.from({ length: 240 }, (_, i) => ({ name: `private-archive-${i}-${'a'.repeat(75)}` })),
      autoModNeedsEnable: true,
    },
  };
}

test('setup preview sends each card as its own message under Discord global text limits', () => {
  const previewMessages = loadPreview();
  const payloads = previewMessages(largePlan(), 'preview-run');
  assert.equal(payloads.length, 4, 'the preview is delivered as four separate messages');

  const allText = [];
  for (const payload of payloads) {
    assert.equal(payload.components.length, 1, 'each message contains exactly one card');
    assert.equal(payload.flags, ui.FLAGS.IS_COMPONENTS_V2 | ui.FLAGS.EPHEMERAL, 'every card stays private');
    const container = payload.components[0].toJSON();
    assert.equal(container.type, 17);
    assert.ok(container.components.length >= 1 && container.components.length <= 10, 'each card stays within the ten-child limit');
    const messageText = container.components.reduce((total, child) => {
      if (child.type !== 10) return total;
      allText.push(child.content);
      return total + child.content.length;
    }, 0);
    assert.ok(messageText <= 4000, `message displayable text is ${messageText} characters`);
  }

  assert.ok(allText.some((text) => /ticket categories/i.test(text)));
  assert.ok(allText.some((text) => /private payment channels/i.test(text)));
  assert.ok(allText.some((text) => text.includes('Apply setup')));
  assert.ok(allText.some((text) => text.includes('+230 more')), 'long role lists are summarized instead of overflowed');
});
