'use strict';

/**
 * EREBUS 6 design tokens.
 *
 * Identity: graphite surfaces, bone-white structure, cold silver copy.
 * Status tones are distinct from each other (in 5.x "amber" was grey, so a
 * warning looked like an ordinary notice). Every rendered message picks one
 * tone; nothing else chooses colours directly.
 */

const COLORS = Object.freeze({
  bone: 0xf2f2f2,
  silver: 0xc8c8c8,
  frost: 0xe2e2e2,
  muted: 0x828282,
  graphite: 0x242424,
  night: 0x111111,
  // Semantic states are true grayscale; meaning is conveyed by copy, not hue.
  info: 0xb5b5b5,
  success: 0xe2e2e2,
  warning: 0x858585,
  danger: 0xffffff,
  gold: 0xc8c8c8,
  // 5.x names remain grayscale aliases so older callers keep working.
  green: 0xe2e2e2,
  amber: 0x858585,
  red: 0xffffff,
});

const TONES = Object.freeze({
  brand: COLORS.bone,
  neutral: COLORS.silver,
  info: COLORS.info,
  success: COLORS.success,
  warning: COLORS.warning,
  danger: COLORS.danger,
  muted: COLORS.muted,
  highlight: COLORS.gold,
});

/** Plain-text marks: no custom emoji, so nothing breaks in servers without them. */
const MARKS = Object.freeze({
  success: '✓',
  warning: '!',
  danger: '×',
  info: '·',
  neutral: '●',
  brand: '●',
  muted: '○',
  highlight: '★',
  dot: '·',
  bullet: '•',
  arrow: '→',
  star: '★',
  starEmpty: '☆',
});

const BRAND = 'EREBUS';

/** Bumped whenever rendered output changes shape; part of every panel hash. */
const DESIGN_VERSION = '6.0.3';
const RENDERER_VERSION = 4;

/** Discord limits enforced before anything is sent. */
const LIMITS = Object.freeze({
  componentsPerMessage: 40,
  textPerMessage: 4000,
  textDisplay: 4000,
  containerChildren: 10,
  rowButtons: 5,
  customId: 100,
  buttonLabel: 80,
  selectOptions: 25,
  selectPlaceholder: 150,
  optionLabel: 100,
  embedTotal: 6000,
});

function toneColor(tone) {
  return TONES[tone] ?? TONES.brand;
}

module.exports = { COLORS, TONES, MARKS, BRAND, DESIGN_VERSION, RENDERER_VERSION, LIMITS, toneColor };
