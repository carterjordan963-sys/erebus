'use strict';

/**
 * Renderer and design-system checks (master prompt 4.7).
 *
 *   - every permanent panel and every control center page renders within
 *     Components V2 limits, and every control on it is routed;
 *   - the house style holds: sentence-case headings, no decorative
 *     "01 / 02" numbering, no emoji in body text, at most one image;
 *   - the published hash moves when the design, renderer or definition
 *     version moves, so the reconciler cannot call an old design current.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, close, migrate } = require('../src/db/connection');
const settings = require('../src/core/settings');
const sessions = require('../src/core/sessions');
const ui = require('../src/ui/components');
const { fakeServer } = require('./helpers/fakeDiscord');

let reconciler;
let routes;
let parse;

test.before(() => {
  connect(':memory:');
  migrate({ backup: false });
  require('./helpers/runtime').mountOnce();
  reconciler = require('../src/panels/reconciler');
  ({ routes, parse } = require('../src/core/interactions'));
});
test.after(() => close());

function texts(components) {
  const out = [];
  ui.walk(components, (component) => {
    if (component.type === ui.TYPES.TEXT_DISPLAY) out.push(String(component.content || ''));
  });
  return out;
}

function images(components) {
  let count = 0;
  ui.walk(components, (component) => {
    if (component.type === ui.TYPES.THUMBNAIL) count += 1;
    if (component.type === ui.TYPES.MEDIA_GALLERY) count += (component.items || []).length;
  });
  return count;
}

/** Problems with a rendered screen, as readable strings. */
function styleProblems(name, components) {
  const problems = ui.validate({ components }).map((problem) => `${name}: ${problem}`);
  ui.walk(components, (component) => {
    if (!component.custom_id) return;
    const action = parse(component.custom_id);
    const kind = component.type === ui.TYPES.BUTTON ? 'button' : 'select';
    if (!action) problems.push(`${name}: control ${component.custom_id} is outside the e3 namespace`);
    else if (!routes.has(`${kind}:${action.domain}:${action.action}`)) problems.push(`${name}: ${component.custom_id} has no ${kind} route`);
  });
  for (const block of texts(components)) {
    for (const line of block.split('\n')) {
      const heading = /^#{1,3}\s+(.*)$/.exec(line.trim());
      if (heading) {
        const words = heading[1].replace(/EREBUS|FAQ|ID|XP|DM|AFK|URL|V2/g, '').match(/[A-Za-z]{3,}/g) || [];
        if (words.length && words.every((word) => word === word.toUpperCase())) problems.push(`${name}: all-caps heading "${heading[1]}"`);
      }
      if (/(^|\s)0[1-9]\s*[/·.|]\s/.test(line)) problems.push(`${name}: decorative numbering in "${line.slice(0, 40)}"`);
    }
    if (/\p{Emoji_Presentation}/u.test(block)) problems.push(`${name}: emoji in body text "${block.slice(0, 40)}"`);
    if (/<a?:\w+:\d+>/.test(block)) problems.push(`${name}: custom emoji markup`);
  }
  if (images(components) > 1) problems.push(`${name}: more than one image`);
  return problems;
}

test('every permanent panel renders within limits and follows the house style', () => {
  const guildId = String(10n ** 17n + 9501n);
  const problems = [];
  for (const key of reconciler.keys()) {
    const preview = reconciler.preview(key, guildId);
    assert.ok(preview, `${key} did not render`);
    problems.push(...styleProblems(`panel ${key}`, preview.components));
  }
  assert.deepEqual(problems, []);
});

test('banners are opt-in and replace the thumbnail rather than adding to it', () => {
  const guildId = String(10n ** 17n + 9502n);
  const plain = reconciler.preview('support', guildId);
  assert.equal(plain.files, undefined, 'no banner unless the server turns them on');
  settings.set(guildId, 'design.banners', true);
  const withBanner = reconciler.preview('support', guildId);
  if (withBanner.files?.length) {
    assert.equal(images(withBanner.components), 1);
    assert.notEqual(reconciler.hashOf(withBanner.definition, withBanner), reconciler.hashOf(plain.definition, plain), 'turning banners on is an update');
  }
});

test('the published hash changes with the definition, renderer and design versions', () => {
  const guildId = String(10n ** 17n + 9503n);
  const preview = reconciler.preview('rules', guildId);
  const { definition } = preview;
  const base = reconciler.hashOf(definition, preview);
  assert.equal(reconciler.hashOf(definition, preview), base, 'stable for the same input');
  assert.notEqual(reconciler.hashOf({ ...definition, version: definition.version + 1 }, preview), base);

  // Re-load the reconciler with a different design and renderer version, as a
  // future release would ship. The same panel must hash differently.
  const tokens = require('../src/ui/tokens');
  const resolved = require.resolve('../src/panels/reconciler');
  const saved = { design: tokens.DESIGN_VERSION, renderer: tokens.RENDERER_VERSION, module: require.cache[resolved] };
  try {
    delete require.cache[resolved];
    tokens.DESIGN_VERSION = `${saved.design}-next`;
    assert.notEqual(require('../src/panels/reconciler').hashOf(definition, preview), base, 'design version is part of the hash');
    delete require.cache[resolved];
    tokens.DESIGN_VERSION = saved.design;
    tokens.RENDERER_VERSION = saved.renderer + 1;
    assert.notEqual(require('../src/panels/reconciler').hashOf(definition, preview), base, 'renderer version is part of the hash');
  } finally {
    tokens.DESIGN_VERSION = saved.design;
    tokens.RENDERER_VERSION = saved.renderer;
    require.cache[resolved] = saved.module;
  }
});

test('every control center page renders for an owner within limits', async () => {
  const control = require('../src/systems/control');
  const views = require('../src/systems/controlSections');
  const server = fakeServer();
  server.addChannel({ name: 'general', visibleTo: [server.guildId] });
  const owner = server.addMember({ id: server.ownerId });
  const interaction = {
    guild: server.guild, guildId: server.guildId, member: owner, user: owner.user, client: server.client,
  };
  const sid = sessions.create({ guildId: server.guildId, userId: owner.id, action: 'control' });
  const problems = [];
  for (const key of ['overview', ...views.SECTIONS.map(([value]) => value)]) {
    try {
      const screen = await control.render(interaction, sid, key);
      const payload = ui.message(screen, { ephemeral: true });
      problems.push(...styleProblems(`control ${key}`, payload.components));
    } catch (error) {
      problems.push(`control ${key}: ${error.message}`);
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(views.SECTIONS.length >= 20, `expected the full control center, found ${views.SECTIONS.length} pages`);
});

test('control center pages never show secrets', async () => {
  const control = require('../src/systems/control');
  const server = fakeServer();
  const owner = server.addMember({ id: server.ownerId });
  const interaction = { guild: server.guild, guildId: server.guildId, member: owner, user: owner.user, client: server.client };
  const sid = sessions.create({ guildId: server.guildId, userId: owner.id, action: 'control' });
  const views = require('../src/systems/controlSections');
  const secrets = {
    'integrations.webhook': 'https://example.invalid/webhook-secret-value-1',
    'purchase.payment.link': 'payment-link-secret-value-2',
    'custom.api_key': 'api-key-secret-value-3',
  };
  for (const [key, value] of Object.entries(secrets)) {
    assert.ok(views.SECRET_KEY.test(key), `${key} is treated as secret`);
    settings.set(server.guildId, key, value);
  }
  const shown = [];
  for (const key of ['overview', 'advanced', 'integrations', 'diagnostics', 'automation']) {
    const screen = await control.render(interaction, sid, key);
    shown.push(...texts(ui.message(screen).components));
  }
  for (const value of Object.values(secrets)) assert.ok(!shown.join('\n').includes(value), `secret value rendered: ${value}`);
  assert.ok(!shown.join('\n').includes(process.env.DISCORD_BOT_TOKEN || 'token-not-set-in-tests'));
});

test('labels written in capitals by older code are shown in sentence case', () => {
  const layouts = require('../src/ui/layouts');
  const card = layouts.card({
    eyebrow: 'EREBUS / RECOVERY',
    title: 'PANIC MODE ACTIVE',
    description: 'Public channels are locked.',
    sections: [{ title: 'READY WHEN YOU ARE', body: 'Open the form below.' }],
    footer: 'READ ONLY · NO SERVER CHANGES',
  });
  const shown = texts([card]).join('\n');
  assert.match(shown, /EREBUS · Recovery/);
  assert.match(shown, /Panic mode active/);
  assert.match(shown, /Ready when you are/);
  assert.match(shown, /Read only · no server changes/);
  assert.doesNotMatch(shown, /PANIC MODE|READY WHEN|NO SERVER CHANGES|RECOVERY/);
});
