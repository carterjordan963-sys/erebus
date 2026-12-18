'use strict';

/**
 * Layouts: the only way EREBUS composes Components V2 messages.
 *
 *   notice   short result or error, one tone, optional facts and actions
 *   card     a titled surface with sections and controls (panels, centers)
 *   confirm  a preview of a high-impact action with Confirm / Cancel
 *   fromEmbed  converts a classic embed into an equivalent container
 *
 * Headings are sentence case, the brand mark is a small eyebrow line, and
 * banners appear only when a caller passes one explicitly.
 */
const ui = require('./components');
const text = require('./text');
const { COLORS, MARKS, LIMITS, toneColor } = require('./tokens');

const HEADER_BUDGET = 1100;
const CARD_TEXT_BUDGET = 3600;

function heading(title, level = 2) {
  return `${'#'.repeat(level)} ${text.truncate(text.sentenceCase(title), 180)}`;
}

function headerBlock({ eyebrow, title, description, level = 2 }) {
  return [
    eyebrow === false ? '' : text.eyebrow(eyebrow),
    title ? heading(title, level) : '',
    description ? text.truncate(description, HEADER_BUDGET) : '',
  ].filter(Boolean).join('\n');
}

function sectionText(sections, budget) {
  const parts = [];
  let remaining = budget;
  for (const item of (sections || []).filter(Boolean)) {
    if (remaining <= 32) break;
    const title = item.title ? `**${text.truncate(text.sentenceCase(item.title), 90)}**\n` : '';
    const gap = parts.length ? '\n\n' : '';
    const body = text.truncate(String(item.body ?? ''), Math.max(0, remaining - gap.length - title.length));
    const piece = `${gap}${title}${body}`.trimEnd();
    if (!piece.trim()) continue;
    parts.push(piece);
    remaining -= piece.length;
  }
  return parts.join('');
}

/**
 * A titled surface. Compatible with the 5.x card() signature so feature code
 * keeps working; the rendering follows the 6.0 design rules.
 */
function card({
  eyebrow = '',
  title,
  description = '',
  sections = [],
  controls = [],
  footer = '',
  accent,
  tone,
  iconUrl = '',
  bannerUrl = '',
}) {
  if (!title) throw new TypeError('A card needs a title.');
  const color = accent ?? toneColor(tone || 'brand');
  const header = headerBlock({ eyebrow, title, description });
  const footerText = footer ? `-# ${text.truncate(text.sentenceCase(footer), 180)}` : '';
  const children = [];
  const banner = ui.mediaGallery(bannerUrl);
  if (banner) children.push(banner);
  // One image at most: with a banner, a square icon would only repeat the brand.
  const icon = banner ? null : ui.thumbnail(iconUrl);
  children.push(icon ? ui.section(ui.textDisplay(header), icon) : ui.textDisplay(header));
  const body = sectionText(sections, Math.max(0, CARD_TEXT_BUDGET - header.length - footerText.length));
  if (body) {
    children.push(ui.separator(1, false));
    children.push(ui.textDisplay(body));
  }
  const rows = (controls || []).map(ui.json).filter((row) => row?.type === ui.TYPES.ACTION_ROW).slice(0, 5);
  if (rows.length) {
    children.push(ui.separator(1, true));
    children.push(...rows);
  }
  if (footerText) children.push(ui.textDisplay(footerText));
  return ui.container(children.slice(0, LIMITS.containerChildren), color);
}

const TONE_MARK = { success: MARKS.success, warning: MARKS.warning, danger: MARKS.danger };

/** Short outcome message. */
function notice({ tone = 'info', title, body = '', fields = [], footer = '', actions = [], eyebrow = false }) {
  const mark = TONE_MARK[tone] ? `${TONE_MARK[tone]} ` : '';
  const lines = [
    eyebrow ? text.eyebrow(eyebrow) : '',
    title ? `### ${mark}${text.truncate(text.sentenceCase(title), 160)}` : '',
    body ? text.truncate(body, 2600) : '',
  ].filter(Boolean);
  const children = [ui.textDisplay(lines.join('\n') || 'Done.')];
  const factLines = fields.filter((field) => field && field.value !== undefined && field.value !== null && String(field.value).trim())
    .map((field) => `**${text.truncate(text.sentenceCase(field.name), 80)}** ${MARKS.dot} ${text.truncate(String(field.value), 900)}`);
  if (factLines.length) children.push(ui.textDisplay(text.truncate(factLines.join('\n'), 1200)));
  const rows = (actions || []).map(ui.json).filter((row) => row?.type === ui.TYPES.ACTION_ROW).slice(0, 3);
  if (rows.length) children.push(...rows);
  if (footer) children.push(ui.textDisplay(`-# ${text.truncate(footer, 200)}`));
  return ui.container(children, toneColor(tone));
}

function noticeMessage(options, { ephemeral = true } = {}) {
  return ui.message([notice(options)], { ephemeral });
}

/** Preview of a high-impact action. Buttons carry only an opaque session id. */
function confirm({
  title,
  summary,
  impact = [],
  warning = '',
  confirmId,
  cancelId,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = true,
  expiresAt = null,
  eyebrow = 'Confirmation required',
}) {
  const body = [
    summary ? text.truncate(summary, 1200) : '',
    impact.length ? `**What will happen**\n${text.bullets(impact.map((line) => text.truncate(line, 300)).slice(0, 15))}` : '',
    warning ? `**Before you confirm**\n${text.truncate(warning, 600)}` : '',
    expiresAt ? `-# This preview expires ${text.relative(expiresAt)}. Nothing changes until you confirm.` : '-# Nothing changes until you confirm.',
  ].filter(Boolean).join('\n\n');
  const children = [
    ui.textDisplay(headerBlock({ eyebrow, title, level: 3 })),
    ui.textDisplay(body),
    ui.separator(1, true),
    ui.actionRow(
      ui.button(confirmId, confirmLabel, danger ? 4 : 1),
      ui.button(cancelId, cancelLabel, 2),
    ),
  ];
  return ui.container(children, toneColor(danger ? 'danger' : 'warning'));
}

/** Compact "label value · label value" statistics line. */
function stats(pairs) {
  return pairs
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([label, value]) => `${label} **${value}**`)
    .join(`  ${MARKS.dot}  `);
}

/* --------------------------------------------- classic embed → container */

const KNOWN_COLORS = new Map([
  [COLORS.success, 'success'], [COLORS.warning, 'warning'], [COLORS.danger, 'danger'], [COLORS.info, 'info'],
]);

/**
 * Convert a classic embed (EmbedBuilder or JSON) into a container that shows
 * the same information. Returns null when the embed cannot be represented.
 */
function fromEmbed(embedLike, { budget = LIMITS.textPerMessage } = {}) {
  const embed = typeof embedLike?.toJSON === 'function' ? embedLike.toJSON() : embedLike;
  if (!embed || typeof embed !== 'object') return null;
  if (embed.video) return null;
  const children = [];
  const headerLines = [];
  if (embed.author?.name) headerLines.push(`-# ${text.truncate(text.sentenceCase(embed.author.name), 120)}`);
  if (embed.title) {
    const title = text.truncate(text.sentenceCase(embed.title), 200);
    headerLines.push(`### ${embed.url && /^https:\/\//i.test(embed.url) ? `[${title}](${embed.url})` : title}`);
  }
  if (embed.description) headerLines.push(String(embed.description));
  const header = headerLines.join('\n').trim();

  const fieldLines = [];
  let inlineRun = [];
  const flush = () => {
    if (inlineRun.length) fieldLines.push(inlineRun.join(`  ${MARKS.dot}  `));
    inlineRun = [];
  };
  for (const field of embed.fields || []) {
    const name = String(field.name || '').replace(/​/g, '').trim();
    const value = String(field.value || '').replace(/​/g, '').trim();
    if (!name && !value) continue;
    if (field.inline && !value.includes('\n') && value.length <= 120) {
      inlineRun.push(`**${text.sentenceCase(name)}** ${value}`);
    } else {
      flush();
      fieldLines.push(`${name ? `**${text.sentenceCase(name)}**\n` : ''}${value}`);
    }
  }
  flush();
  const fieldsText = fieldLines.join('\n\n').trim();

  const footerBits = [];
  if (embed.footer?.text) footerBits.push(text.sentenceCase(embed.footer.text));
  if (embed.timestamp) footerBits.push(`<t:${Math.floor(new Date(embed.timestamp).getTime() / 1000)}:f>`);
  const footer = footerBits.length ? `-# ${text.truncate(footerBits.join(` ${MARKS.dot} `), 300)}` : '';

  const total = header.length + fieldsText.length + footer.length;
  if (!header && !fieldsText) return null;
  if (total > budget) return null;

  const thumb = ui.thumbnail(embed.thumbnail?.url);
  if (header) children.push(thumb ? ui.section(ui.textDisplay(header), thumb) : ui.textDisplay(header));
  if (fieldsText) children.push(ui.textDisplay(fieldsText));
  const image = /^https:\/\//i.test(String(embed.image?.url || '')) ? ui.mediaGallery(embed.image.url) : null;
  if (image) children.push(image);
  if (footer) children.push(ui.textDisplay(footer));
  const color = Number.isInteger(embed.color) ? embed.color : COLORS.bone;
  return ui.container(children, color);
}

function toneOfColor(color) {
  return KNOWN_COLORS.get(color) || 'brand';
}

module.exports = { card, notice, noticeMessage, confirm, stats, heading, headerBlock, sectionText, fromEmbed, toneOfColor };
