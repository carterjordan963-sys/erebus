'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const tokens = require('../src/ui/tokens');
const fs = require('node:fs');
const path = require('node:path');

function isGrayscale(hex) {
  const value = Number(hex);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  return r === g && g === b;
}

test('all shared EREBUS design tokens are strict grayscale', () => {
  for (const [name, value] of Object.entries(tokens.COLORS)) {
    assert.equal(isGrayscale(value), true, `${name} must use equal RGB channels`);
  }
});

test('panel design and renderer revisions force permanent panels to refresh in place', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/panels/definitions.js'), 'utf8');
  assert.match(source, /const DEFINITION_VERSION = 18;/);
  assert.equal(tokens.DESIGN_VERSION, '6.0.3');
  assert.equal(tokens.RENDERER_VERSION, 4);
  const activePanels = [...source.matchAll(/^  ([a-zA-Z][A-Za-z0-9]*): \{\n    key: '\1',[\s\S]*?^    retired: true,/gm)];
  // Only the two legacy access panels are retired; active permanent panels
  // inherit DEFINITION_VERSION and are reconciled by the shared publisher.
  assert.equal(activePanels.length, 2, 'only the two legacy access panels should be retired');
  for (const key of ['rules','purchase','clips','giveaways','suggestions','vouches','ticketTranscripts','staff','partnerships','support','applications']) {
    const block = source.match(new RegExp(`^  ${key}: \\{([\\s\\S]*?)(?=^  [a-zA-Z][A-Za-z0-9]*: \\{|^};)`, 'm'))?.[1];
    assert.ok(block, `missing panel definition: ${key}`);
    assert.match(block, /version: DEFINITION_VERSION/);
  }
});
