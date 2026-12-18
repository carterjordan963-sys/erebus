'use strict';

process.env.DATABASE_PATH = ':memory:';
process.env.DISCORD_BOT_TOKEN = `${Buffer.from(String(10n ** 17n + 88_000n)).toString('base64').replace(/=+$/, '')}.testsg.signatureabcdefghijklmnop`;

const test = require('node:test');
const assert = require('node:assert');

const config = require('../src/config');
const connection = require('../src/db/connection');
const scheduler = require('../src/services/scheduler');
const panels = require('../src/services/panels');
const interactions = require('../src/core/interactions');
const giveaways = require('../src/systems/giveaways');
const embeds = require('../src/services/embeds');

connection.connect();
connection.migrate();

test('the application id is decoded from the token', () => {
  assert.equal(config.clientId, String(10n ** 17n + 88_000n));
});

test('migrations create the full schema', () => {
  const tables = connection
    .db()
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all()
    .map((row) => row.name);
  for (const expected of ['panels', 'giveaways', 'giveaway_entries', 'tickets', 'suggestions', 'vouches', 'polls', 'jobs', 'applications', 'role_menus']) {
    assert.ok(tables.includes(expected), `missing table ${expected}`);
  }
});

test('a scheduled job can only be claimed once', () => {
  scheduler.schedule('test.job', Date.now() - 1, { marker: 'once' });
  const job = connection.db().prepare(`SELECT * FROM jobs WHERE kind = 'test.job'`).get();
  assert.equal(scheduler.claim(job.id), true);
  assert.equal(scheduler.claim(job.id), false);
});

test('a panel has one identity per guild and channel', () => {
  panels.bind('g1', 'clips', String(10n ** 17n + 84_000n));
  panels.bind('g1', 'clips', String(10n ** 17n + 89_000n));
  const rows = connection.db().prepare(`SELECT * FROM panels WHERE guild_id = 'g1' AND panel_key = 'clips'`).all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].channel_id, String(10n ** 17n + 89_000n));
});

test('component ids round-trip and reject foreign namespaces', () => {
  const id = interactions.cid('gw', 'enter', 42);
  assert.deepEqual(interactions.parse(id), { domain: 'gw', action: 'enter', args: ['42'] });
  assert.equal(interactions.parse('other:gw:enter'), null);
});

test('giveaway eligibility enforces the configured requirements', () => {
  const member = {
    roles: { cache: new Map([[String(10n ** 17n + 92_000n), {}]]) },
    user: { createdTimestamp: Date.now() - 30 * 86_400_000 },
    joinedTimestamp: Date.now() - 10 * 86_400_000,
  };
  member.roles.cache.has = (id) => id === String(10n ** 17n + 92_000n);

  assert.equal(giveaways.eligible(member, {}).ok, true);
  assert.equal(giveaways.eligible(member, { roleId: String(10n ** 17n + 92_000n) }).ok, true);
  assert.equal(giveaways.eligible(member, { roleId: String(10n ** 17n + 84_000n) }).ok, false);
  assert.equal(giveaways.eligible(member, { minAccountAgeDays: 60 }).ok, false);
});

test('the visual identity stays inside one palette', () => {
  const panel = embeds.panel({ section: 'CLIPS', title: 'CLIP SUBMISSIONS', description: 'Upload a clip.' });
  const json = panel.toJSON();
  assert.equal(json.color, embeds.PALETTE.bone);
  assert.match(json.author.name, /^EREBUS · Clips$/, 'the brand line is the author row');
  assert.equal(json.title, 'Clip submissions', 'headings are sentence case');
  assert.equal(json.footer, undefined, 'no footer unless a note is given');
  assert.equal(json.timestamp, undefined, 'panels are not events and carry no timestamp');
});
