'use strict';

/**
 * Runtime gate (part of npm run build): boots everything except the Discord
 * connection against an in-memory database and checks what would otherwise
 * only fail in the server.
 *
 *   - every migration applies to an empty database; integrity and foreign keys hold
 *   - every module mounts; no duplicate interaction routes
 *   - every command has an access policy and passes Discord's payload limits
 *   - every permanent panel renders within Components V2 limits, and every
 *     control on it has a registered route
 *   - every scheduled job kind referenced by a module has a handler
 *   - every custom ID written in the source (cid('domain', 'action', ...)) has
 *     a registered route, so no control is posted that nothing answers
 *
 * `node scripts/checkRuntime.js inventory.json` also writes an inventory.
 */
process.env.DATABASE_PATH = ':memory:';
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'warn';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const connection = require('../src/db/connection');

const MAX_COMPONENTS = 40;
const MAX_TEXT = 4000;

function inspectPayload(name, payload, routes, parse) {
  let displayText = 0;
  let count = 0;
  const ids = [];
  const visit = (encoded) => {
    const item = encoded?.toJSON?.() || encoded;
    if (!item || typeof item !== 'object') return;
    count += 1;
    if (item.type === 10) displayText += String(item.content || '').length;
    const id = item.custom_id;
    if (id) {
      const action = parse(id);
      const kind = item.type === 2 ? 'button' : 'select';
      assert.ok(action, `${name}: control ${id} does not use the e3 namespace`);
      assert.ok(id.length <= 100, `${name}: custom ID longer than 100 characters`);
      assert.ok(routes.has(`${kind}:${action.domain}:${action.action}`), `${name}: control ${id} has no registered ${kind} route`);
      ids.push(id);
    }
    for (const child of item.components || []) visit(child);
    if (item.accessory) visit(item.accessory);
  };
  for (const component of payload.components || []) visit(component);
  assert.ok(count <= MAX_COMPONENTS, `${name} has ${count} components (maximum ${MAX_COMPONENTS})`);
  assert.ok(displayText <= MAX_TEXT, `${name} has ${displayText} characters of display text (maximum ${MAX_TEXT})`);
  return { name, count, displayText, controls: ids.length };
}

/**
 * domain:action pairs of every custom ID written in src/: cid('domain',
 * 'action', …) calls and IDs spelled out as text ('e3:domain:action…').
 */
const CUSTOM_ID_PATTERNS = [
  /\bcid\(\s*'([A-Za-z0-9_-]+)'\s*,\s*'([A-Za-z0-9_-]+)'/g,
  /['"`]e3:([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)/g,
];

function sourceCustomIds(dir = path.join(__dirname, '..', 'src')) {
  const found = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [key, where] of sourceCustomIds(full)) if (!found.has(key)) found.set(key, where);
      continue;
    }
    if (!entry.name.endsWith('.js')) continue;
    const source = fs.readFileSync(full, 'utf8');
    for (const pattern of CUSTOM_ID_PATTERNS) {
      for (const match of source.matchAll(pattern)) {
        const key = `${match[1]}:${match[2]}`;
        const line = source.slice(0, match.index).split('\n').length;
        if (!found.has(key)) found.set(key, `${path.relative(path.join(__dirname, '..'), full)}:${line}`);
      }
    }
  }
  return found;
}

function check() {
  const database = connection.connect(':memory:');
  try {
    const migrations = connection.migrate({ backup: false });
    assert.ok(connection.quickCheck().ok, 'quick_check failed on a fresh database');
    const fkProblems = database.prepare('PRAGMA foreign_key_check').all();
    assert.equal(fkProblems.length, 0, 'foreign_key_check reported problems');

    const kernel = require('../src/app/kernel');
    const manifests = kernel.mountModules();
    kernel.loadCommands();
    const registry = require('../src/core/registry');
    const { routes, parse } = require('../src/core/interactions');
    const jobs = require('../src/core/jobs');
    const { hub } = require('../src/core/events');
    const policies = require('../src/security/policies');
    const panels = require('../src/services/panels');

    const problems = registry.validate();
    assert.equal(problems.length, 0, `command payload problems: ${problems.join('; ')}`);
    const body = registry.payload();
    for (const json of body) assert.ok(policies.COMMANDS[json.name], `/${json.name} has no access policy`);

    const guildId = String(10n ** 17n + 86_000n);
    const permanentPanels = panels.keys().map((key) => {
      const preview = panels.preview(key, guildId);
      assert.ok(preview, `panel ${key} did not render`);
      return inspectPayload(`panel ${key}`, preview, routes, parse);
    });

    const routed = new Set([...routes.keys()].map((key) => key.split(':').slice(1).join(':')));
    const customIds = sourceCustomIds();
    const unrouted = [...customIds].filter(([key]) => !routed.has(key)).map(([key, where]) => `e3:${key} (${where})`);
    assert.equal(unrouted.length, 0, `custom IDs with no registered route: ${unrouted.join(', ')}`);

    const tables = connection.userTables();
    const inventory = {
      version: require('../package.json').version,
      modules: manifests.map((m) => ({ name: m.name, routes: m.routes.length, events: m.events.length, jobs: m.jobs.length, ready: m.ready.length })),
      commands: body.map((json) => ({ name: json.name, subcommands: registry.subcommandPaths(json) })),
      routes: [...routes.keys()].sort(),
      jobs: [...jobs.handlers.keys()].sort(),
      events: hub.events().map(String).sort(),
      migrations: [...migrations],
      tables,
      permanentPanels,
    };
    const destination = process.argv[2];
    if (destination) fs.writeFileSync(destination, `${JSON.stringify(inventory, null, 2)}\n`);
    process.stdout.write(`EREBUS runtime gate passed: ${manifests.length} modules, ${body.length} commands, ${routes.size} routes, `
      + `${jobs.handlers.size} job kinds, ${permanentPanels.length} panels, ${customIds.size} custom IDs routed, ${migrations.length} migrations, ${tables.length} tables.\n`);
  } finally {
    connection.close();
  }
}

try {
  check();
} catch (error) {
  process.stderr.write(`EREBUS runtime gate failed: ${error.stack || error.message}\n`);
  process.exitCode = 1;
}
