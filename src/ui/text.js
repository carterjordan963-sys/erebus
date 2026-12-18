'use strict';

/**
 * Text conventions for everything EREBUS writes.
 *
 * - Sentence case for titles and headings; ALL-CAPS input is converted
 *   (known acronyms keep their capitals).
 * - Text supplied by members is escaped before it is placed in markdown.
 * - Times are Discord timestamps so every reader sees their own time zone.
 */
const { escapeMarkdown } = require('discord.js');
const { BRAND, MARKS } = require('./tokens');

const ACRONYMS = new Set(['EREBUS', 'FAQ', 'ID', 'IDS', 'XP', 'SLA', 'URL', 'DM', 'DMS', 'API', 'VC', 'GIF', 'MP4', 'MB', 'UTC', 'CSV', 'JSON', 'OK', 'AFK']);

function clean(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function truncate(value, max, ellipsis = '…') {
  const text = clean(value);
  if (!Number.isFinite(max) || max <= 0) return '';
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - ellipsis.length)).trimEnd()}${ellipsis}`;
}

/** Convert ALL-CAPS text to sentence case; leave mixed-case text alone. */
function sentenceCase(value) {
  const text = clean(value);
  if (!text || text !== text.toUpperCase() || !/[A-Z]/.test(text)) return text;
  const lowered = text.toLowerCase().replace(/[a-z0-9]+/g, (word) => (ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase() : word));
  return lowered.replace(/^([^a-zA-Z]*)([a-z])/, (_m, lead, letter) => `${lead}${letter.toUpperCase()}`);
}

/** First letter in capitals, the rest as given: "open" → "Open". */
function capitalize(value) {
  const text = clean(value);
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : text;
}

/** Escape member-supplied text for safe use inside markdown. */
function escape(value) {
  return escapeMarkdown(clean(value));
}

function plural(count, singular, pluralForm = `${singular}s`) {
  const n = Number(count) || 0;
  return `${n.toLocaleString('en-US')} ${n === 1 ? singular : pluralForm}`;
}

function timestamp(ms, style = 'f') {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return 'never';
  return `<t:${Math.floor(value / 1000)}:${style}>`;
}

const relative = (ms) => timestamp(ms, 'R');

function stars(rating) {
  const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return `${MARKS.star.repeat(n)}${MARKS.starEmpty.repeat(5 - n)}`;
}

function eyebrow(section) {
  const label = sentenceCase(String(section || '').replace(/^EREBUS\s*[·•/|—-]*\s*/i, ''));
  return `-# ${BRAND}${label ? ` ${MARKS.dot} ${label}` : ''}`;
}

/** "Label: value" lines, skipping empty values. */
function facts(pairs) {
  return pairs
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([label, value]) => `**${label}** ${MARKS.dot} ${value}`)
    .join('\n');
}

function bullets(items, { empty = '', mark = MARKS.bullet } = {}) {
  const list = (items || []).map(clean).filter(Boolean);
  if (!list.length) return empty;
  return list.map((item) => `${mark} ${item}`).join('\n');
}

function duration(ms) {
  let rest = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
  const parts = [];
  for (const [unit, size] of [['d', 86400], ['h', 3600], ['m', 60], ['s', 1]]) {
    if (rest >= size || (unit === 's' && !parts.length)) {
      parts.push(`${Math.floor(rest / size)}${unit}`);
      rest %= size;
    }
    if (parts.length === 2) break;
  }
  return parts.join(' ');
}

module.exports = { clean, truncate, sentenceCase, capitalize, escape, plural, timestamp, relative, stars, eyebrow, facts, bullets, duration, ACRONYMS };
