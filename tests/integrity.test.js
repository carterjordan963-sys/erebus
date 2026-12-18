'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function javascriptFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return javascriptFiles(target);
    return entry.isFile() && target.endsWith('.js') ? [target] : [];
  });
}

test('all static relative JavaScript imports resolve to a file', () => {
  const files = [...javascriptFiles(path.join(root, 'src')), ...javascriptFiles(path.join(root, 'scripts'))];
  const missing = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const pattern = /require\(['"](\.\.?\/[^'"]+)['"]\)/g;
    for (const match of source.matchAll(pattern)) {
      const requested = path.resolve(path.dirname(file), match[1]);
      const candidates = [requested, `${requested}.js`, path.join(requested, 'index.js'), path.join(requested, 'package.json')];
      if (!candidates.some((candidate) => fs.existsSync(candidate))) {
        missing.push(`${path.relative(root, file)} -> ${match[1]}`);
      }
    }
  }
  assert.deepEqual(missing, [], `Unresolved local imports:\n${missing.join('\n')}`);
});

test('public member-access panels contain no role-grant controls', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/panels/content.js'), 'utf8');
  const verification = source.slice(source.indexOf('  verification: {'));
  const roles = source.slice(source.indexOf('  roles: {'));
  assert.doesNotMatch(verification.split('\n  roles: {')[0], /cid\(['"]verify['"],\s*['"]go['"]\)/);
  assert.doesNotMatch(roles, /roleSelect|roleButton|self.?assign/i);
});

test('help no longer advertises a public role picker', () => {
  const source = fs.readFileSync(path.join(root, 'src/commands/help.js'), 'utf8');
  assert.match(source, /member access is assigned automatically/i);
  assert.doesNotMatch(source, /\/(?:verify|roles claim)|role picker/i);
});

test('retired verified-role setting is hidden from current configuration output', () => {
  const source = fs.readFileSync(path.join(root, 'src/commands/config.js'), 'utf8');
  assert.match(source, /\['roles\.verified', 'channels\.roles'\]\.includes\(key\)/);
});


test('obsolete public member-role panel is retired and is not offered for binding', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'panels', 'definitions.js'), 'utf8');
  const roleStart = source.indexOf('  roles: {');
  const panelBlock = source.slice(roleStart, source.indexOf('\n};', roleStart));
  assert.match(panelBlock, /retired: true/);
  assert.match(panelBlock, /version: 11/);
  const panelService = fs.readFileSync(path.join(__dirname, '..', 'src', 'panels', 'reconciler.js'), 'utf8');
  assert.match(panelService, /filter\(\(key\) => !definitions\[key\]\.retired\)/);
  const welcome = fs.readFileSync(path.join(__dirname, '..', 'src', 'systems', 'welcome.js'), 'utf8');
  assert.doesNotMatch(welcome, /channels\.roles/);
});
