'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ui = require('../src/services/components');

test('Components V2 cards serialize as flagged messages without legacy embed content', () => {
  const payload = ui.message([
    ui.card({
      eyebrow: 'EREBUS / TEST',
      title: 'Premium panel',
      description: 'A monochrome management surface.',
      sections: [
        { title: 'Overview', body: 'Persistent settings.' },
        { title: 'Actions', body: 'Validated controls.' },
      ],
      controls: [ui.actionRow(ui.button('e3:test:action', 'Run test', 1))],
    }),
  ], { ephemeral: true });

  const container = payload.components[0].toJSON();
  assert.equal(payload.flags, ui.FLAGS.IS_COMPONENTS_V2 | ui.FLAGS.EPHEMERAL);
  assert.equal('content' in payload, false);
  assert.equal('embeds' in payload, false);
  assert.equal(container.type, 17);
  assert.equal(container.accent_color, ui.COLORS.bone);
  assert.ok(container.components.length <= 10);
  assert.equal(container.components[0].type, 10);
});

test('select menus occupy their own action row and support current guild resource types', () => {
  const row = ui.actionRow(ui.channelSelect('e3:test:channel', 'Choose channel', { channelTypes: [0, 5, 4] }));
  assert.equal(row.components[0].type, 8);
  assert.deepEqual(row.components[0].channel_types, [0, 5, 4]);
  assert.throws(() => ui.actionRow(ui.button('e3:test:a', 'A'), ui.select('e3:test:s', 'Select', [{ label: 'One', value: 'one' }])), /only component/);
});

test('component limits are validated before a request reaches Discord', () => {
  assert.throws(() => ui.textDisplay('x'.repeat(4001)), /4,000/);
  assert.throws(() => ui.button('', 'Invalid'), /custom id/);
  assert.throws(() => ui.select('e3:test:s', 'Select', [{ label: 'One', value: 'one' }], { minValues: 2, maxValues: 1 }), /min\/max/);
  assert.throws(() => ui.container(Array.from({ length: 11 }, () => ui.textDisplay('line'))), /one and ten/);
});

test('message updates do not attempt to change message flags', () => {
  const payload = ui.update([ui.card({ title: 'Update' })]);
  assert.equal('flags' in payload, false);
  assert.equal(payload.components[0].toJSON().type, 17);
});


test('Components V2 cards keep custom art as a full-width banner, never a square thumbnail', () => {
  const file = { name: 'erebus-banner-information.jpg' };
  const payload = ui.message([
    ui.card({ title: 'Brand panel', bannerUrl: 'attachment://erebus-banner-information.jpg', iconUrl: 'attachment://ignored-square-mark.png' }),
  ], { files: [file] });
  const container = payload.components[0].toJSON();
  assert.deepEqual(payload.files, [file]);
  assert.equal(container.components[0].type, 12);
  assert.equal(container.components[0].items[0].media.url, 'attachment://erebus-banner-information.jpg');
  assert.equal('description' in container.components[0].items[0], false, 'banner must not add an ALT control');
  assert.equal(container.components.some((component) => component.type === 9 && component.accessory?.type === 11), false);
});

test('setup-sized cards stay within the ten-child Discord container limit', () => {
  const payload = ui.message([
    ui.card({
      eyebrow: 'EREBUS / SERVER SETUP',
      title: 'Review the server plan',
      description: 'Preview only.',
      sections: Array.from({ length: 7 }, (_, index) => ({ title: `Section ${index + 1}`, body: 'Reviewed configuration.' })),
      controls: [ui.actionRow(ui.button('e3:test:apply', 'Apply setup', 1), ui.button('e3:test:cancel', 'Cancel', 2))],
      footer: 'PREVIEW ONLY',
    }),
  ]);
  const card = payload.components[0].toJSON();
  assert.ok(card.components.length <= 10);
  assert.ok(card.components.some((component) => component.type === 10 && /SECTION 7/i.test(component.content)));
});

test('panel cards support full-width custom banner galleries and safe external link actions', () => {
  const payload = ui.message([
    ui.card({
      eyebrow: 'EREBUS / SERVER RULES',
      title: 'Community rules',
      bannerUrl: 'attachment://erebus-banner-information.jpg',
      sections: [{ title: 'THE STANDARD', body: 'Respect members and protect privacy.' }],
      controls: [ui.actionRow(ui.linkButton('https://example.com/store', 'Open store'))],
    }),
  ], { files: [{ name: 'erebus-banner-information.jpg' }, { name: 'erebus-mark.png' }] });
  const container = payload.components[0].toJSON();
  assert.equal(container.components[0].type, 12);
  assert.equal(container.components[0].items[0].media.url, 'attachment://erebus-banner-information.jpg');
  assert.equal(container.components[1].type, 10, 'the header follows the banner directly');
  assert.match(container.components[1].content, /## Community rules/);
  assert.equal(container.components.some((component) => component.type === 9 && component.accessory?.type === 11), false);
  const row = container.components.find((component) => component.type === 1);
  assert.equal(row.components[0].style, 5);
  assert.equal(row.components[0].url, 'https://example.com/store');
  assert.ok(container.components.length <= 10);
});

test('link buttons reject unsafe non-HTTPS destinations', () => {
  assert.throws(() => ui.linkButton('javascript:alert(1)', 'Open'), /HTTPS/);
  assert.throws(() => ui.linkButton('https://example.com', ''), /label/);
});


test('thumbnail media does not add an ALT control unless a description is explicitly supplied', () => {
  const bare = ui.thumbnail('attachment://erebus-mark.png');
  assert.equal('description' in bare, false);
  const described = ui.thumbnail('attachment://erebus-mark.png', 'Accessible brand mark');
  assert.equal(described.description, 'Accessible brand mark');
});

/* ------------------------------------------- read-back shape comparison */

const { shape } = require('../src/ui/fingerprint');

const rendered = () => ui.message([
  ui.card({
    eyebrow: 'EREBUS / SHAPE',
    title: 'Panel',
    description: 'Compared against what Discord returns.',
    sections: [{ title: 'Section', body: 'Body text. | choice' }],
    controls: [ui.actionRow(ui.button('e3:test:action', 'Run test', 1))],
  }),
]).components.map((component) => component.toJSON());

// Discord returns generated ids on every component and may omit the optional
// container accent. Nothing else is added that the panel did not render.
const live = (components) => JSON.parse(JSON.stringify(components)).map((component) => ({
  ...component,
  id: 'gen-container',
  accent_color: undefined,
  components: (component.components || []).map((child) => ({ ...child, id: `gen-${child.type}` })),
}));

test('the read-back comparison ignores transport fields Discord adds', () => {
  const components = rendered();
  assert.equal(shape(components), shape(live(components)), 'same design compares equal without ids or accent');
  assert.equal(JSON.stringify(components), JSON.stringify(rendered()), 'comparison does not mutate the payload');
  // Discord reports `spoiler: false` on every container; the panel never sets it, so it
  // is a live default, not a design difference (confirmed against a real payload).
  const withSpoiler = JSON.parse(JSON.stringify(components));
  withSpoiler[0].spoiler = false;
  assert.equal(shape(components), shape(withSpoiler), 'the reported spoiler default is not a design difference');
});

test('the read-back comparison still catches a different design', () => {
  const components = rendered();
  const mutate = (fn) => { const copy = JSON.parse(JSON.stringify(components)); fn(copy); return copy; };
  assert.notEqual(shape(components), shape(mutate((c) => { c[0].components[0].content = 'Changed text'; })), 'different text');
  assert.notEqual(shape(components), shape(mutate((c) => { c[0].components.splice(1, 1); })), 'a missing section');
  assert.notEqual(shape(components), shape(mutate((c) => {
    c[0].components.find((child) => child.type === 1).components[0].label = 'Other label';
  })), 'a different button label');
  assert.notEqual(shape(components), shape(mutate((c) => {
    c[0].components.find((child) => child.type === 1).components[0].disabled = true;
  })), 'a disabled button');
  assert.notEqual(shape(components), shape(mutate((c) => { c.push({ type: 10, content: 'extra' }); })), 'an extra component');
  // A spoiler is caught by the exact comparison; a field that is not one of Discord's
  // documented read-back defaults is caught even by the order-insensitive fallback.
  assert.notEqual(JSON.stringify(components), JSON.stringify(mutate((c) => { c[0].spoiler = true; })), 'a spoiler flag');
  assert.notEqual(shape(components), shape(mutate((c) => { c[0].accessory = { type: 11 }; })), 'an unexpected container field');
});
