'use strict';

const logger = require('../core/logger');
const ui = require('./components');

const PROMPTS = Object.freeze({
  clips: Object.freeze({
    customId: 'e3:clip:open',
    section: 'COMMUNITY MEDIA',
    title: 'Share another highlight',
    description: 'Got another moment worth sharing? Attach your video and add a little context.',
    label: 'Submit another clip',
  }),
  vouches: Object.freeze({
    customId: 'e3:vouch:open',
    section: 'COMMUNITY REPUTATION',
    title: 'Leave a vouch',
    description: 'Share an honest review of your experience with a team member.',
    label: 'Leave a vouch',
  }),
  suggestions: Object.freeze({
    customId: 'e3:suggest:open',
    section: 'COMMUNITY IDEAS',
    title: 'Put an idea forward',
    description: 'Have an improvement in mind? Send it to the team for consideration.',
    label: 'Submit a suggestion',
  }),
});

/** Build a compact Components V2 call-to-action for the end of a feed. */
function buildPrompt(kind) {
  const prompt = PROMPTS[kind];
  if (!prompt) throw new TypeError(`Unknown EREBUS submission prompt: ${kind}`);
  return ui.message([
    ui.card({
      eyebrow: `QUICK ACCESS / ${prompt.section}`,
      title: prompt.title,
      description: prompt.description,
      sections: [{
        title: 'READY WHEN YOU ARE',
        body: 'Use the button below to open the private submission form. Your post will appear in this channel.',
      }],
      controls: [ui.actionRow(ui.button(prompt.customId, prompt.label, 2))],
      footer: 'EREBUS  •  COMMUNITY CONTRIBUTIONS',
      accent: ui.COLORS.silver,
    }),
  ]);
}

/**
 * Post a fresh button box after a successful public submission. Failure to add
 * the convenience box must never turn a successful clip/review/idea into a
 * failed submission or remove the content that was already published.
 */
async function postPrompt(channel, kind) {
  if (!channel || typeof channel.send !== 'function') return null;
  try {
    return await channel.send(buildPrompt(kind));
  } catch (error) {
    logger.warn(`Could not post the ${kind} quick-submit prompt in channel ${channel.id || 'unknown'}`, error);
    return null;
  }
}

module.exports = { PROMPTS, buildPrompt, postPrompt };
