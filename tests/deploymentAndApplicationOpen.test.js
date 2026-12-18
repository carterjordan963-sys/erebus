'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('deployment root contains the configured startup entry and matching version metadata', () => {
  assert.ok(fs.existsSync(path.join(root, 'index.js')), 'index.js must be at the project root');
  assert.ok(fs.existsSync(path.join(root, 'package.json')), 'package.json must be at the project root');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.equal(pkg.version, lock.version);
  const loader = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  assert.match(loader, /path\.join\(root, 'package\.json'\)/, 'the loader reads its build label from package.json');
  assert.doesNotMatch(loader, /const BUILD = '\d/, 'no hard-coded build label to drift');
  assert.equal(pkg.scripts.start, 'node index.js');
});

test('partnership application panel action has a matching open handler', () => {
  const panel = fs.readFileSync(path.join(root, 'src/panels/definitions.js'), 'utf8');
  const apps = fs.readFileSync(path.join(root, 'src/systems/applications.js'), 'utf8');
  assert.match(panel, /cid\('apply',\s*'open',\s*'partnership'\)/);
  assert.match(apps, /mod\.button\('apply',\s*'open'/);
  assert.match(apps, /applicationModal\(args\[0\]\)/);
});
