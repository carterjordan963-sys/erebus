'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('EREBUS cards use a compact brand hierarchy without numbered section labels', () => {
  const ui = require('../src/services/components');
  const card = ui.card({ eyebrow: 'EREBUS / Support', title: 'Open a ticket', description: 'Describe the issue',
    sections: [{ title: 'Keep it private', body: 'Ask privately' }], bannerUrl: 'https://example.com/banner.png' }).toJSON();
  const text = card.components.filter((item) => item.type === 10).map((item) => item.content).join('\n');
  assert.match(text, /-# EREBUS · Support/);
  assert.match(text, /\*\*Keep it private\*\*/);
  assert.doesNotMatch(text, /✦|···|\b01\b/);
  assert.equal(card.components.some((item) => item.type === 12), true);
  assert.equal(card.components.some((item) => item.type === 9), false);
  assert.ok(text.length <= 4000);
});

test('global embed responses take every colour from the shared token set', () => {
  const source = read('src/services/embeds.js');
  assert.match(source, /require\('\.\.\/ui\/tokens'\)/);
  assert.match(source, /ink: COLORS\.night/);
  const literals = [...new Set((source.match(/0x[0-9a-f]{6}/gi) || []).map((hex) => hex.toLowerCase()))];
  assert.deepEqual(literals, ['0xffffff'], 'no one-off colours outside ui/tokens.js');
  assert.doesNotMatch(source, /0x5865f2/i);
  const embeds = require('../src/services/embeds');
  assert.match(embeds.info({ section: 'Logs', title: 'x' }).toJSON().author.name, /^EREBUS · Logs$/);
});

test('all active permanent panels are versioned so a release republishes them', () => {
  const definitions = require('../src/panels/definitions');
  const reconciler = require('../src/panels/reconciler');
  for (const key of ['rules', 'purchase', 'clips', 'giveaways', 'suggestions', 'vouches', 'ticketTranscripts', 'staff', 'partnerships', 'support', 'applications']) {
    assert.equal(definitions[key].version, definitions.DEFINITION_VERSION, `${key} carries the current definition version`);
    assert.ok(definitions[key].version > 16, `${key} is newer than the 5.4.1 panels`);
  }
  const body = { components: [{ type: 10, content: 'same text' }] };
  assert.notEqual(reconciler.hashOf({ version: 17 }, body), reconciler.hashOf({ version: 18 }, body),
    'a definition version bump changes the content hash, so stored messages become stale');
});

test('quick-submit boxes use the EREBUS embed style and neutral button treatment', () => {
  const source = read('src/services/submissionPrompts.js');
  assert.match(source, /QUICK ACCESS/);
  assert.match(source, /ui\.card\(/);
  assert.match(source, /ui\.button\(prompt\.customId, prompt\.label, 2\)/);
  for (const id of ['e3:clip:open', 'e3:vouch:open', 'e3:suggest:open']) assert.ok(source.includes(id));
});
