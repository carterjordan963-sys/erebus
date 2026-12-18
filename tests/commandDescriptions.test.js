'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'src', 'commands');
const files = fs.readdirSync(dir).filter((name) => name.endsWith('.js'));

test('all static Discord command and option descriptions fit the 100-character API limit', () => {
  const violations = [];
  const pattern = /\.setDescription\(\s*(['\"])((?:\\.|(?!\1)[^\\])*?)\1\s*\)/gs;
  for (const name of files) {
    const source = fs.readFileSync(path.join(dir, name), 'utf8');
    for (const match of source.matchAll(pattern)) {
      const description = match[2].replace(/\\(['\"\\])/g, '$1');
      if (description.length > 100) {
        violations.push(`${name}:${source.slice(0, match.index).split('\n').length} (${description.length})`);
      }
    }
  }
  assert.deepEqual(violations, []);
});
