'use strict';

process.env.DATABASE_PATH = ':memory:';
process.env.DISCORD_BOT_TOKEN = `${Buffer.from(String(10n ** 17n + 88_000n)).toString('base64').replace(/=+$/, '')}.testsg.signatureabcdefghijklmnop`;

const test = require('node:test');
const assert = require('node:assert');

const connection = require('../src/db/connection');
const leveling = require('../src/systems/leveling');
const starboard = require('../src/systems/starboard');
const security = require('../src/systems/security');
const reminders = require('../src/systems/reminders');
const custom = require('../src/systems/custom');
const automation = require('../src/systems/automation');
const control = require('../src/systems/control');

connection.connect();
connection.migrate();

test('the engagement and security tables exist', () => {
  const tables = connection
    .db()
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all()
    .map((row) => row.name);
  for (const expected of [
    'level_config',
    'member_levels',
    'level_rewards',
    'starboard_config',
    'starboard_entries',
    'reminders',
    'temp_voice',
    'security_config',
    'security_incidents',
    'lockdown_channels',
    'automations',
    'custom_commands',
    'autoresponders',
  ]) {
    assert.ok(tables.includes(expected), `missing table ${expected}`);
  }
});

test('levels derive from XP and never go backwards', () => {
  assert.equal(leveling.xpForLevel(0), 100);
  assert.equal(leveling.xpForLevel(1), 155);
  assert.deepEqual(leveling.progress(0), { level: 0, into: 0, needed: 100 });
  assert.equal(leveling.progress(99).level, 0);
  assert.equal(leveling.progress(100).level, 1);
  assert.equal(leveling.progress(254).level, 1);
  assert.equal(leveling.progress(255).level, 2);
});

test('level settings round-trip through the database', () => {
  leveling.ensure('g-levels');
  leveling.save('g-levels', { message_xp: 25, voice_xp: 3, message_cooldown: 90_000 });
  const cfg = leveling.config('g-levels');
  assert.equal(cfg.message_xp, 25);
  assert.equal(cfg.voice_xp, 3);
  assert.equal(cfg.message_cooldown, 90_000);
});

test('a starboard requires a channel and a threshold', () => {
  starboard.save('g-star', { channel_id: String(10n ** 17n + 90_000n), emoji: '⭐', threshold: 5, enabled: 1 });
  const cfg = starboard.config('g-star');
  assert.equal(cfg.channel_id, String(10n ** 17n + 90_000n));
  assert.equal(cfg.threshold, 5);
  starboard.save('g-star', { enabled: 0 });
  assert.equal(starboard.config('g-star').enabled, 0);
});

test('security defaults are protective and saved thresholds stick', () => {
  const defaults = security.config('g-sec');
  assert.equal(defaults.antiraid, 1);
  assert.equal(defaults.antinuke, 1);
  security.save('g-sec', { raid_threshold: 12, nuke_threshold: 4, raid_action: 'quarantine' });
  const cfg = security.config('g-sec');
  assert.equal(cfg.raid_threshold, 12);
  assert.equal(cfg.nuke_threshold, 4);
  assert.equal(cfg.raid_action, 'quarantine');
  const id = security.incident('g-sec', { kind: 'raid', severity: 'high', detail: { joins: 12 } });
  assert.ok(id > 0);
  assert.equal(security.recentIncidents('g-sec').length, 1);
});

test('reminders are listed and cancelled per user', () => {
  const id = reminders.create({ guildId: 'g-rem', userId: 'u-rem', channelId: 'c-rem', body: 'drink water', runAt: Date.now() + 60_000 });
  assert.equal(reminders.list('u-rem').length, 1);
  assert.equal(reminders.cancel(id, 'someone-else'), false);
  assert.equal(reminders.cancel(id, 'u-rem'), true);
  assert.equal(reminders.list('u-rem').length, 0);
});

test('custom commands and autoresponders are server-scoped', () => {
  const name = custom.addCommand('g-custom', { name: 'Rules!', body: 'Read the rules.', createdBy: 'u1' });
  assert.equal(name, 'rules');
  assert.equal(custom.command('g-custom', 'rules').body, 'Read the rules.');
  assert.equal(custom.command('other-guild', 'rules'), undefined);
  assert.equal(custom.removeCommand('g-custom', 'rules'), true);

  custom.addResponder('g-custom', 'Hello', 'Hi {user}.');
  assert.equal(custom.responders('g-custom')[0].trigger, 'hello');
  assert.equal(custom.removeResponder('g-custom', 'HELLO'), true);
});

test('automations validate triggers and actions', () => {
  assert.throws(() => automation.add('g-auto', { name: 'bad trigger', trigger: 'nope', actions: [{ type: 'add_role', roleId: '1' }] }));
  assert.throws(() => automation.add('g-auto', { name: 'bad action', trigger: 'member.join', actions: [{ type: 'explode' }] }));
  automation.add('g-auto', {
    name: 'Welcome role',
    trigger: 'member.join',
    actions: [{ type: 'add_role', roleId: String(10n ** 17n + 91_000n) }],
    cooldownMs: 0,
  });
  assert.equal(automation.list('g-auto').length, 1);
  assert.equal(automation.toggle('g-auto', 'Welcome role', false).enabled, 0);
  assert.equal(automation.remove('g-auto', 'Welcome role'), true);
  assert.equal(automation.list('g-auto').length, 0);
});

test('the control center exposes every section and module', () => {
  // The 24 sections the 6.0 brief requires; the admin group adds access, panels and similar pages.
  const REQUIRED = ['overview', 'moderation', 'automod', 'security', 'roles', 'channels', 'logging', 'welcome',
    'verification', 'tickets', 'applications', 'reports', 'automation', 'community', 'leveling', 'giveaways',
    'suggestions', 'events', 'utilities', 'analytics', 'backups', 'integrations', 'diagnostics', 'advanced'];
  assert.equal(REQUIRED.length, 24);
  const sectionKeys = control.SECTIONS.map(([key]) => key);
  for (const key of REQUIRED) assert.ok(sectionKeys.includes(key), `missing control center section: ${key}`);
  // Only the seven systems whose event paths honour modules.<key> are exposed
  // as switches; presenting more would advertise switches that do nothing.
  assert.equal(control.MODULES.length, 7);
  const keys = control.SECTIONS.map(([key]) => key);
  assert.ok(keys.includes('security'));
  assert.ok(keys.includes('diagnostics'));
  assert.equal(new Set(keys).size, keys.length, 'section keys are unique');
  const moduleKeys = control.MODULES.map(([key]) => key);
  assert.deepEqual([...moduleKeys].sort(), ['automation', 'automod', 'custom', 'leveling', 'security', 'starboard', 'tempvoice']);
  assert.equal(new Set(moduleKeys).size, moduleKeys.length, 'module keys are unique');
});
