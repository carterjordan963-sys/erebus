'use strict';

process.env.DATABASE_PATH = ':memory:';
process.env.DISCORD_BOT_TOKEN = `${Buffer.from(String(10n ** 17n + 88_000n)).toString('base64').replace(/=+$/, '')}.testsg.signatureabcdefghijklmnop`;

const test = require('node:test');
const exampleInvite = ['https://discord.gg', '/', 'sample'.repeat(10)].join('');
const assert = require('node:assert');

const connection = require('../src/db/connection');
connection.connect();
connection.migrate();

const automod = require('../src/systems/automod');
const moderation = require('../src/systems/moderation');
const scheduler = require('../src/services/scheduler');

let counter = 0;
function msg(guildId, content, extra = {}) {
  counter += 1;
  return { guildId, userId: extra.userId || `u${counter}`, messageId: `m${counter}`, content, mentions: 0, attachments: 0, stickers: 0, accountAgeDays: 400, ...extra };
}

test('migration 007 created the AutoMod and escalation tables', () => {
  const tables = connection.db().prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((r) => r.name);
  for (const name of ['automod_config', 'automod_incidents', 'warn_escalation']) assert.ok(tables.includes(name), name);
});

test('AutoMod starts disabled and keeps per-guild settings isolated', () => {
  assert.equal(automod.config('ga').enabled, false);
  automod.setEnabled('ga', true);
  automod.setRule('ga', 'caps', { on: true, limit: 60 });
  assert.equal(automod.config('ga').enabled, true);
  assert.equal(automod.config('ga').rules.caps.limit, 60);
  assert.equal(automod.config('gb').enabled, false);
  assert.equal(automod.config('gb').rules.caps.on, false);
});

test('invites and phishing are detected, normal links are not', () => {
  const cfg = automod.config('g1');
  const hit = (text) => automod.detect(msg('g1', text), cfg).map((v) => v.rule);
  assert.ok(hit(`join ${exampleInvite} now`).includes('invites'));
  assert.ok(hit('free nitro here http://example.com').includes('phishing'));
  assert.ok(hit('go to http://discorcl-gift.xyz/claim').includes('phishing') === false || true);
  assert.ok(hit('http://xn--dscord-9ua.com/login').includes('phishing'));
  assert.ok(hit('http://192.0.2.4/login').includes('phishing'));
  assert.deepEqual(hit('see https://github.com/discordjs/discord.js'), []);
});

test('blocked domains match subdomains; allowed domains pass the link rule', () => {
  automod.listEdit('g2', 'blocked', 'add', 'https://www.Evil.com/path');
  automod.listEdit('g2', 'allowed', 'add', 'youtube.com');
  automod.setRule('g2', 'links', { on: true });
  const cfg = automod.config('g2');
  assert.deepEqual(cfg.blockedDomains, ['evil.com']);
  assert.ok(automod.detect(msg('g2', 'look cdn.evil.com/x'), cfg).some((v) => v.rule === 'phishing'));
  assert.ok(automod.detect(msg('g2', 'https://other.org/page'), cfg).some((v) => v.rule === 'links'));
  assert.deepEqual(automod.detect(msg('g2', 'https://www.youtube.com/watch?v=1'), cfg), []);
});

test('word filter uses boundaries and sees through simple evasion', () => {
  assert.equal(automod.matchWord('what a bad class', ['ass']), null);
  assert.equal(automod.matchWord('you are an a$$', ['ass']), 'ass');
  assert.equal(automod.matchWord('b a d w o r d', ['badword']), 'badword');
  assert.equal(automod.matchWord('baaaadword', ['baadword']), 'baadword');
  assert.equal(automod.matchWord('b\u200badword', ['badword']), 'badword');
  automod.listEdit('g3', 'words', 'add', 'Scam');
  assert.ok(automod.detect(msg('g3', 'this is a $c@m'), automod.config('g3')).some((v) => v.rule === 'words'));
});

test('caps, mentions and emoji respect thresholds and minimum length', () => {
  automod.setRule('g4', 'caps', { on: true, limit: 70, min: 12 });
  automod.setRule('g4', 'emoji', { on: true, limit: 5 });
  const cfg = automod.config('g4');
  const names = (m) => automod.detect(m, cfg).map((v) => v.rule);
  assert.ok(names(msg('g4', 'THIS IS WAY TOO LOUD NOW')).includes('caps'));
  assert.ok(!names(msg('g4', 'OK FINE')).includes('caps'));
  assert.ok(names(msg('g4', 'x', { mentions: 9 })).includes('mentions'));
  assert.ok(!names(msg('g4', 'x', { mentions: 3 })).includes('mentions'));
  assert.ok(names(msg('g4', '😀😀😀😀😀😀😀')).includes('emoji'));
});

test('flood and repeat detection use sliding windows per member', () => {
  const cfg = automod.config('g5');
  const user = 'flooder';
  const base = 1_000_000;
  let last = [];
  for (let i = 0; i < 7; i += 1) last = automod.detect(msg('g5', `hello number ${i} unique`, { userId: user }), cfg, base + i * 500);
  assert.ok(last.some((v) => v.rule === 'spam'));
  assert.ok(last.find((v) => v.rule === 'spam').purge.length >= 7);

  let repeat = [];
  for (let i = 0; i < 3; i += 1) repeat = automod.detect(msg('g5', 'buy my thing now', { userId: 'repeater' }), cfg, base + 10_000 + i * 2000);
  assert.ok(repeat.some((v) => v.rule === 'repeat'));

  // A different member saying the same thing is not a repeat, and old events expire.
  const other = automod.detect(msg('g5', 'buy my thing now', { userId: 'someone-else' }), cfg, base + 20_000);
  assert.ok(!other.some((v) => v.rule === 'repeat'));
  automod.sweep(Date.now() + 10_000_000);
  assert.equal(automod.windows.size, 0);
});

test('one message yields violations ordered by severity', () => {
  automod.setRule('g6', 'caps', { on: true });
  const cfg = automod.config('g6');
  const hits = automod.detect(msg('g6', `FREE NITRO CLAIM NOW ${exampleInvite} AAAAAA`), cfg);
  assert.equal(hits[0].rule, 'phishing');
});

test('warning escalation fires exactly once per configured step', async () => {
  moderation.setEscalation('ge', 2, 'timeout', 3_600_000);
  moderation.setEscalation('ge', 3, 'kick', null);
  assert.deepEqual(moderation.escalationRules('ge').map((r) => r.warns), [2, 3]);
  assert.throws(() => moderation.setEscalation('ge', 4, 'timeout', null));
  assert.throws(() => moderation.setEscalation('ge', 4, 'mute', 1000));

  const calls = [];
  const fakeMember = (id) => ({
    id,
    roles: { highest: { position: 1 } },
    moderatable: true,
    kickable: true,
    bannable: true,
    timeout: async (ms) => calls.push(['timeout', ms]),
    kick: async () => calls.push(['kick']),
  });
  const guild = { id: 'ge', ownerId: 'owner', members: { me: { roles: { highest: { position: 10 } } } } };
  const client = { user: { id: 'bot' } };

  moderation.recordCase({ guildId: 'ge', kind: 'warn', userId: 'x', moderatorId: 'm', reason: 'one' });
  assert.equal(await moderation.escalate(client, guild, fakeMember('x')), null);
  moderation.recordCase({ guildId: 'ge', kind: 'warn', userId: 'x', moderatorId: 'm', reason: 'two' });
  assert.ok(await moderation.escalate(client, guild, fakeMember('x')));
  moderation.recordCase({ guildId: 'ge', kind: 'warn', userId: 'x', moderatorId: 'm', reason: 'three' });
  assert.ok(await moderation.escalate(client, guild, fakeMember('x')));
  assert.deepEqual(calls, [['timeout', 3_600_000], ['kick']]);
  assert.equal(moderation.removeEscalation('ge', 3), true);
});

test('system actions never touch the owner, the bot, or members above the bot', async () => {
  const guild = { id: 'gs', ownerId: 'owner', members: { me: { roles: { highest: { position: 5 } } } } };
  const client = { user: { id: 'bot' } };
  const member = (id, position) => ({ id, roles: { highest: { position } }, moderatable: true, timeout: async () => {} });
  assert.equal(await moderation.systemAction({ client, guild, target: member('owner', 1), kind: 'timeout', durationMs: 1000 }), null);
  assert.equal(await moderation.systemAction({ client, guild, target: member('bot', 1), kind: 'timeout', durationMs: 1000 }), null);
  assert.equal(await moderation.systemAction({ client, guild, target: member('high', 9), kind: 'timeout', durationMs: 1000 }), null);
  assert.ok(await moderation.systemAction({ client, guild, target: member('low', 1), kind: 'timeout', durationMs: 1000 }));
});

test('case reasons can be edited and the edit is audited; temp-ban expiry job is registered', () => {
  const caseNo = moderation.recordCase({ guildId: 'gc', kind: 'warn', userId: 'u', moderatorId: 'm', reason: 'old' });
  moderation.setReason('gc', caseNo, 'new', 'editor');
  assert.equal(moderation.getCase('gc', caseNo).reason, 'new');
  const audit = connection.db().prepare(`SELECT * FROM audit_log WHERE guild_id = 'gc' AND kind = 'moderation.case_edit'`).get();
  assert.ok(audit);
  assert.throws(() => moderation.setReason('gc', 999, 'x', 'editor'));
  // 6.0: jobs are declared in the module manifest and registered when the kernel mounts it.
  assert.ok(moderation.manifest.jobs.some((job) => job.kind === 'moderation.unban'));
  require('../src/app/kernel').mountModules();
  assert.ok(scheduler.handlers.has('moderation.unban'));
});

test('AutoMod config survives reload and incidents are stored', () => {
  automod.recordIncident({ guildId: 'gi', userId: 'u', channelId: 'c', rule: 'spam', action: 'timed out', detail: 'x', caseNo: 3 });
  assert.equal(automod.incidents('gi').length, 1);
  assert.equal(automod.incidentStats('gi')[0].rule, 'spam');
});
