'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function getCardText(card) {
  return card.components.filter((component) => component.type === 10).map((component) => component.content).join('\n');
}

test('shared panel renderer never generates numeric section labels', () => {
  const ui = require('../src/services/components');
  const payload = ui.message([ui.card({
    eyebrow: 'EREBUS / DESIGN CHECK',
    title: 'A cleaner panel',
    description: 'Clear, calm, and easy to scan.',
    sections: [
      { title: 'Overview', body: 'A useful summary.' },
      { title: 'What happens next', body: 'A clear action.' },
    ],
    controls: [ui.actionRow(ui.button('e3:test:run', 'Continue', 2))],
  })]);
  const card = payload.components[0].toJSON();
  const text = getCardText(card);
  assert.match(text, /\*\*Overview\*\*/);
  assert.match(text, /\*\*What happens next\*\*/);
  assert.doesNotMatch(text, /\*\*\s*0[1-9]\s*\//);
});

test('all member-facing permanent panels avoid numbered headings and process lists', () => {
  const content = read('src/panels/definitions.js');
  const welcome = read('src/systems/welcome.js');
  const vouches = read('src/systems/vouches.js');
  assert.doesNotMatch(content, /0[1-9]\s*[·/]/);
  assert.doesNotMatch(welcome, /0[1-9]\s*\//);
  assert.doesNotMatch(vouches, /STEP\s+[0-9]+\s+OF\s+[0-9]+/i);
  // 6.0 numbers rules on purpose (members cite "rule 4"); custom bullet lists become numbered.
  const { formatRules } = require('../src/panels/definitions');
  assert.equal(formatRules('- Be kind\n- No spam'), '**1.** Be kind\n**2.** No spam');
  assert.equal(formatRules('Plain paragraph'), 'Plain paragraph');
});

test('staff panel includes actionable queue health beyond simple totals', () => {
  const connection = require('../src/db/connection');
  connection.connect(':memory:');
  try {
    connection.migrate({ backup: false });
    const guildId = String(10n ** 17n + 4242n);
    connection.db().prepare(`INSERT INTO tickets (id, guild_id, channel_id, opener_id, category, status, priority, created_at)
      VALUES (1, ?, 'c1', 'u1', 'general', 'open', 'urgent', ?)`).run(guildId, Date.now() - 3_600_000);
    const panel = require('../src/services/panels').preview('staff', guildId);
    const shown = panel.components[0].toJSON().components.filter((item) => item.type === 10).map((item) => item.content).join('\n');
    for (const label of ['Unassigned', 'Urgent', 'Past target', 'Suggestions', 'Live giveaways', 'AutoMod incidents (24h)', 'Satisfaction', 'Oldest open ticket']) {
      assert.ok(shown.includes(label), `Staff panel should include ${label}`);
    }
    assert.match(shown, /Unassigned \*\*1\*\*/, 'the unclaimed urgent ticket is counted');
    assert.match(shown, /Urgent \*\*1\*\*/);
    const ids = [];
    require('../src/ui/components').walk(panel.components, (component) => component.custom_id && ids.push(component.custom_id));
    for (const id of ['e3:staff:dashboard', 'e3:staff:pending', 'e3:store:staffOrders', 'e3:ticket:archive']) assert.ok(ids.includes(id), `missing shortcut ${id}`);
  } finally {
    connection.close();
  }
});

test('quick-submit prompts are Components V2 cards and retain working action ids', () => {
  const { PROMPTS, buildPrompt } = require('../src/services/submissionPrompts');
  for (const kind of ['clips', 'vouches', 'suggestions']) {
    const payload = buildPrompt(kind);
    assert.equal(payload.flags & (1 << 15), 1 << 15);
    const card = payload.components[0].toJSON();
    const row = card.components.find((component) => component.type === 1);
    assert.ok(row, `${kind} prompt should contain an action row`);
    assert.equal(row.components[0].custom_id, PROMPTS[kind].customId);
    assert.doesNotMatch(getCardText(card), /\*\*\s*0[1-9]\s*\//);
  }
});
