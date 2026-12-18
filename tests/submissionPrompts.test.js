'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PROMPTS, buildPrompt, postPrompt } = require('../src/services/submissionPrompts');

test('clip, vouch and suggestion follow-up boxes use their existing open actions', () => {
  const expected = {
    clips: ['e3:clip:open', 'Submit another clip'],
    vouches: ['e3:vouch:open', 'Leave a vouch'],
    suggestions: ['e3:suggest:open', 'Submit a suggestion'],
  };
  for (const [kind, [customId, label]] of Object.entries(expected)) {
    const payload = buildPrompt(kind);
    assert.equal(payload.flags & (1 << 15), 1 << 15);
    assert.equal(payload.components.length, 1);
    const card = payload.components[0].toJSON();
    const row = card.components.find((component) => component.type === 1);
    assert.equal(row.components.length, 1);
    assert.equal(row.components[0].custom_id, customId);
    assert.equal(row.components[0].label, label);
    assert.equal('emoji' in row.components[0], false);
    assert.deepEqual(payload.allowedMentions, { parse: [] });
    assert.equal(PROMPTS[kind].customId, customId);
  }
});

test('fresh submit box is appended as a new message after a submission', async () => {
  const sent = [];
  const channel = {
    id: 'test-channel',
    send: async (payload) => {
      sent.push(payload);
      return { id: `message-${sent.length}` };
    },
  };
  const result = await postPrompt(channel, 'clips');
  assert.equal(result.id, 'message-1');
  assert.equal(sent.length, 1);
  const row = sent[0].components[0].toJSON().components.find((component) => component.type === 1);
  assert.equal(row.components[0].custom_id, 'e3:clip:open');
});

test('failure to append a convenience box does not throw or invalidate an existing submission', async () => {
  const channel = { id: 'offline-channel', send: async () => { throw new Error('missing permissions'); } };
  const result = await postPrompt(channel, 'suggestions');
  assert.equal(result, null);
});

test('unknown prompt kinds are rejected before a message is sent', () => {
  assert.throws(() => buildPrompt('tickets'), /Unknown EREBUS submission prompt/);
});

test('all three submission handlers append a follow-up box after successful publication', () => {
  const root = require('node:path').resolve(__dirname, '..');
  const fs = require('node:fs');
  const clips = fs.readFileSync(require('node:path').join(root, 'src/systems/clips.js'), 'utf8');
  const vouches = fs.readFileSync(require('node:path').join(root, 'src/systems/vouches.js'), 'utf8');
  const suggestions = fs.readFileSync(require('node:path').join(root, 'src/systems/suggestions.js'), 'utf8');
  assert.match(clips, /await submissionPrompts\.postPrompt\(channel, 'clips'\)/);
  assert.match(vouches, /await submissionPrompts\.postPrompt\(publicPromptChannel, 'vouches'\)/);
  assert.match(vouches, /await submissionPrompts\.postPrompt\(publicChannel, 'vouches'\)/);
  assert.match(suggestions, /await submissionPrompts\.postPrompt\(channel, 'suggestions'\)/);
});
