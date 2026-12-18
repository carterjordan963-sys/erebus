'use strict';

/**
 * Classic embeds, used where an embed is the right tool: log channels, DMs
 * and messages that other code edits later. Interaction replies built from
 * these helpers are shown as Components V2 notices by the router's
 * presentation layer (src/ui/presentation.js), with the same tone.
 */
const { EmbedBuilder } = require('discord.js');
const config = require('../config');
const components = require('./components');
const { COLORS, BRAND, MARKS } = require('../ui/tokens');
const text = require('../ui/text');

const PALETTE = Object.freeze({
  ink: COLORS.night,
  slab: COLORS.graphite,
  silver: COLORS.silver,
  bone: COLORS.bone,
  white: 0xffffff,
  muted: COLORS.muted,
  green: COLORS.success,
  red: COLORS.danger,
  amber: COLORS.warning,
  info: COLORS.info,
});

const ACCENT = COLORS.bone;

const ACCENT_BY_KIND = Object.freeze({
  panel: COLORS.bone,
  info: COLORS.info,
  success: COLORS.success,
  warning: COLORS.warning,
  error: COLORS.danger,
  moderation: COLORS.danger,
  log: COLORS.muted,
  ticket: COLORS.silver,
  giveaway: COLORS.gold,
  submission: COLORS.silver,
  application: COLORS.bone,
  welcome: COLORS.bone,
});

/** 5.x name; now sentence case rather than title case (ALL CAPS only). */
function titleCase(value) {
  return text.sentenceCase(value);
}

function bounded(value, max, fallback = '') {
  const result = String(value ?? fallback).trim() || fallback;
  return result.length > max ? `${result.slice(0, max - 1).trimEnd()}…` : result;
}

function compose({
  kind = 'info',
  section,
  title,
  description,
  fields = [],
  thumbnail,
  image,
  footerNote,
  timestamp = false,
  author,
}) {
  const embed = new EmbedBuilder().setColor(ACCENT_BY_KIND[kind] ?? ACCENT);
  const heading = bounded(text.sentenceCase(title), 256);
  const summary = bounded(description, 4096);
  if (heading) embed.setTitle(heading);
  if (summary) embed.setDescription(summary);
  const label = text.sentenceCase(section || '');
  const brandAuthor = author || {
    name: label ? `${BRAND} ${MARKS.dot} ${label}` : BRAND,
    ...(config.iconUrl ? { iconURL: config.iconUrl } : {}),
  };
  const authorName = bounded(brandAuthor.name, 256, BRAND);
  embed.setAuthor({ ...brandAuthor, name: authorName });
  const footerText = footerNote ? bounded(text.sentenceCase(footerNote), 400) : '';
  let remaining = 6000 - heading.length - summary.length - authorName.length - footerText.length;
  const clean = [];
  for (const field of fields.filter(Boolean).slice(0, 25)) {
    if (remaining < 2) break;
    const name = field.blank ? '​' : bounded(text.sentenceCase(field.name), Math.min(remaining - 1, 256), 'Details');
    const value = field.blank ? '​' : bounded(field.value, Math.min(remaining - name.length, 1024), '—');
    remaining -= name.length + value.length;
    clean.push({ name, value, inline: !field.blank && Boolean(field.inline) });
  }
  if (clean.length) embed.addFields(clean);
  if (thumbnail && /^https:\/\//i.test(thumbnail)) embed.setThumbnail(thumbnail);
  if (image && /^https:\/\//i.test(image)) embed.setImage(image);
  if (footerText) embed.setFooter({ text: footerText });
  if (timestamp) embed.setTimestamp();
  return embed;
}

function panel(options) {
  return compose({
    kind: 'panel',
    section: options.section,
    title: options.title,
    description: options.description,
    fields: options.fields,
    footerNote: options.footerNote,
    image: options.image || undefined,
  });
}

const info = (options) => compose({ kind: 'info', ...options });
const success = (message, title = 'Done') => compose({ kind: 'success', title, description: message });
const warning = (message, title = 'Check this first') => compose({ kind: 'warning', title, description: message });
const error = (message, title = 'That did not work') => compose({ kind: 'error', title, description: message });

function moderation({ action, targetId, moderatorId, reason, duration, caseNo }) {
  const fields = [
    { name: 'Member', value: `<@${targetId}>`, inline: true },
    { name: 'Moderator', value: `<@${moderatorId}>`, inline: true },
  ];
  if (caseNo) fields.push({ name: 'Case', value: `#${caseNo}`, inline: true });
  if (duration) fields.push({ name: 'Duration', value: duration, inline: true });
  fields.push({ name: 'Reason', value: reason || 'No reason provided' });
  return compose({ kind: 'moderation', section: 'Moderation', title: action, fields, timestamp: true });
}

function clip({ description, authorId, game, url, name }) {
  const fields = [{ name: 'Submitted by', value: `<@${authorId}>`, inline: true }];
  if (game) fields.push({ name: 'Game', value: game, inline: true });
  return compose({
    kind: 'submission', section: 'Community media', title: 'Clip submission', description, fields,
    image: url, footerNote: `Community media${name ? ` · ${name}` : ''}`,
  });
}

function giveaway({ prize, description, hostId, endsAt, winners, entries }) {
  const fields = [
    { name: 'Hosted by', value: `<@${hostId}>`, inline: true },
    { name: 'Winners', value: String(winners), inline: true },
    { name: 'Entries', value: String(entries ?? 0), inline: true },
  ];
  if (endsAt) fields.push({ name: 'Ends', value: `<t:${Math.floor(endsAt / 1000)}:R>`, inline: true });
  return compose({ kind: 'giveaway', section: 'Giveaway', title: prize, description, fields });
}

function log({ title, description, fields = [] }) {
  return compose({ kind: 'log', section: 'Log', title, description, fields, timestamp: true });
}

module.exports = {
  PALETTE,
  ACCENT,
  compose,
  panel,
  info,
  success,
  warning,
  error,
  moderation,
  clip,
  giveaway,
  log,
  titleCase,
  components,
};
