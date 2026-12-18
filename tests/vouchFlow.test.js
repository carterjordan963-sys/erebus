'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'systems', 'vouches.js'), 'utf8');

test('vouch member selection updates once and presents all five star ratings', () => {
  const handlerStart = source.indexOf("mod.select('vouch', 'target'");
  const handlerEnd = source.indexOf("mod.button('vouch', 'rate'", handlerStart);
  assert.ok(handlerStart >= 0 && handlerEnd > handlerStart, 'vouch target handler is registered');
  const handler = source.slice(handlerStart, handlerEnd);
  assert.doesNotMatch(handler, /interaction\.deferUpdate\(\)/, 'select interaction must not be acknowledged twice');
  assert.match(handler, /await interaction\.update\(ratingPrompt\(target\.displayName, draftId\)\)/);
  const promptStart = source.indexOf('function ratingPrompt(');
  const promptEnd = source.indexOf('\nfunction loadDraft(', promptStart);
  const prompt = source.slice(promptStart, promptEnd);
  assert.match(prompt, /\[1, 2, 3, 4, 5\]\.map/);
  assert.match(prompt, /interactions\.cid\('vouch', 'rate', draftId, value\)/);
  assert.match(prompt, /CHOOSE A STAR RATING/);
});

test('vouch approval cannot be enabled without a confirmed private staff review channel', () => {
  assert.match(source, /everyoneCanView !== false/);
  assert.match(source, /staffRoles\(guild\.id, guild\)\.some/);
  assert.match(source, /const requiresApproval = privateQueueReady && setting\(interaction\.guild\.id, 'vouch\.approval', true\) !== false/);
  assert.match(source, /const privateQueueReady = Boolean\(reviewChannel\?\.isTextBased\?\.\(\) && isPrivateReviewChannel/);
});

test('published and approved vouches refresh the permanent vouches panel', () => {
  assert.match(source, /async function refreshVouchesPanel\(client, guildId\)/);
  assert.match(source, /if \(status === 'approved'\) await refreshVouchesPanel\(interaction\.client, interaction\.guild\.id\)/);
  assert.match(source, /if \(status === 'approved'\) await refreshVouchesPanel\(interaction\.client, interaction\.guildId\)/);
});

test('private vouch steps use standard ephemeral embeds and do not switch component message formats', () => {
  assert.match(source, /function privateCard\([\s\S]*?return \{ embeds: \[embed\], components: controls, ephemeral: true/);
  assert.match(source, /delete prompt\.ephemeral/);
  assert.match(source, /\.addComponents\([\s\S]*?new ActionRowBuilder\(\)\.addComponents\(experience\)/);
  assert.doesNotMatch(source, /LabelBuilder|ui\.message\(\[\s*ui\.card/);
});

test('vouch submissions only use a review queue after verifying the queue is still private', () => {
  assert.match(source, /const privateQueueReady = Boolean\(reviewChannel\?\.isTextBased\?\.\(\) && isPrivateReviewChannel\(reviewChannel, interaction\.guild\)\)/);
  assert.match(source, /const requiresApproval = privateQueueReady && setting\(interaction\.guild\.id, 'vouch\.approval', true\) !== false/);
  assert.match(source, /publicChannelId \? await interaction\.guild\.channels\.fetch/);
});
