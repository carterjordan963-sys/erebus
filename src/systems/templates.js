'use strict';

/**
 * Message templates: write a message once, publish it anywhere, and update
 * every published copy in place when the template changes.
 *
 * A template has a name, title, body, optional footer, tone and one optional
 * link button (HTTPS only). Published copies are tracked in managed_messages
 * with a content hash, so updating a template edits only copies that differ
 * and reports each copy's outcome. Mentions in templates never ping.
 *
 * Placeholders ({server}, {member_count}, {owner}) are filled in when a copy
 * is rendered; any other name in braces is refused when the template is
 * saved, so a typo is never published as literal text. A copy whose message
 * was deleted can be posted again in its channel (refresh with repost).
 *
 * Modal custom ID: e3:tpl:save:<name>:<tone>.
 */
const crypto = require('node:crypto');
const { ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, PermissionFlagsBits } = require('discord.js');
const { defineModule } = require('../core/manifest');
const { cid } = require('../core/interactions');
const { db } = require('../db/connection');
const audit = require('../services/audit');
const { UserError, discordCode, DISCORD_CODES } = require('../core/errors');
const ui = require('../ui/components');
const layouts = require('../ui/layouts');
const text = require('../ui/text');
const { DESIGN_VERSION, RENDERER_VERSION } = require('../ui/tokens');

const mod = defineModule('templates', { description: 'Message templates' });

const NAME_RULE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const TONES = Object.freeze(['brand', 'info', 'success', 'warning', 'danger', 'neutral']);

const PLACEHOLDERS = Object.freeze({
  server: (guild) => guild?.name || 'this server',
  member_count: (guild) => (Number.isFinite(guild?.memberCount) ? guild.memberCount.toLocaleString('en-US') : 'every'),
  owner: (guild) => (guild?.ownerId ? `<@${guild.ownerId}>` : 'the server owner'),
});
const PLACEHOLDER = /\{([a-z_]+)\}/g;

function placeholdersIn(...values) {
  return [...new Set(values.flatMap((value) => [...String(value || '').matchAll(PLACEHOLDER)].map((match) => match[1])))];
}

function fill(value, guild) {
  return String(value || '').replace(PLACEHOLDER, (match, name) => (Object.hasOwn(PLACEHOLDERS, name) ? PLACEHOLDERS[name](guild) : match));
}

function normaliseName(value) {
  const name = String(value || '').trim().toLowerCase();
  if (!NAME_RULE.test(name)) throw new UserError('Template names use lowercase letters, numbers and dashes, up to 32 characters.');
  return name;
}

function get(guildId, name) {
  return db().prepare('SELECT * FROM message_templates WHERE guild_id = ? AND name = ?').get(String(guildId), normaliseName(name)) || null;
}

function require_(guildId, name) {
  const row = get(guildId, name);
  if (!row) throw new UserError(`There is no template called “${text.escape(name)}”. \`/template list\` shows them.`);
  return row;
}

function list(guildId) {
  return db().prepare(`SELECT t.*, (SELECT COUNT(*) FROM managed_messages m WHERE m.template_id = t.id) AS copies
    FROM message_templates t WHERE t.guild_id = ? ORDER BY t.name`).all(String(guildId));
}

function copies(templateId) {
  return db().prepare('SELECT * FROM managed_messages WHERE template_id = ? ORDER BY id').all(Number(templateId));
}

/* -------------------------------------------------------------- editing */

function modal(name, tone, current = null) {
  const field = (id, label, style, max, required, value) => {
    const input = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setMaxLength(max).setRequired(required);
    if (value) input.setValue(String(value).slice(0, max));
    return new ActionRowBuilder().addComponents(input);
  };
  return new ModalBuilder()
    .setCustomId(cid('tpl', 'save', name, tone))
    .setTitle(`Template: ${name}`.slice(0, 45))
    .addComponents(
      field('title', 'Title', TextInputStyle.Short, 180, true, current?.title),
      field('body', 'Message ({server}, {member_count}, {owner})', TextInputStyle.Paragraph, 3000, true, current?.body),
      field('footer', 'Small print (optional)', TextInputStyle.Short, 180, false, current?.footer),
      field('link_label', 'Link button text (optional)', TextInputStyle.Short, 80, false, current?.link_label),
      field('link_url', 'Link button address (optional, https://)', TextInputStyle.Short, 512, false, current?.link_url),
    );
}

function validate({ title, body, footer, linkLabel, linkUrl }) {
  if (!String(title || '').trim() || !String(body || '').trim()) throw new UserError('A template needs a title and a message.');
  const unknown = placeholdersIn(title, body, footer).filter((name) => !Object.hasOwn(PLACEHOLDERS, name));
  if (unknown.length) {
    throw new UserError(`Unknown placeholder ${unknown.map((name) => `{${name}}`).join(', ')}. Available: ${Object.keys(PLACEHOLDERS).map((name) => `{${name}}`).join(', ')}.`);
  }
  if (Boolean(linkLabel) !== Boolean(linkUrl)) throw new UserError('A link button needs both its text and its address.');
  if (linkUrl && !/^https:\/\/[^\s]+$/i.test(linkUrl)) throw new UserError('The link address must start with https://.');
}

function save(guildId, name, { title, body, footer, tone, linkLabel, linkUrl, actorId }) {
  const key = normaliseName(name);
  if (!TONES.includes(tone)) throw new UserError(`Tone must be one of: ${TONES.join(', ')}.`);
  validate({ title, body, footer, linkLabel, linkUrl });
  const now = Date.now();
  db().prepare(`INSERT INTO message_templates (guild_id, name, title, body, footer, tone, link_label, link_url, created_by, updated_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, name) DO UPDATE SET title = excluded.title, body = excluded.body, footer = excluded.footer, tone = excluded.tone,
      link_label = excluded.link_label, link_url = excluded.link_url, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(String(guildId), key, title.trim(), body.trim(), footer?.trim() || null, tone, linkLabel?.trim() || null, linkUrl?.trim() || null, actorId, actorId, now, now);
  audit.record({ guildId, kind: 'template.save', actorId, detail: { name: key } });
  return get(guildId, key);
}

/** Copy a template under a new name. Published copies stay with the original. */
function duplicate(guildId, fromName, toName, actorId) {
  const source = require_(guildId, fromName);
  const key = normaliseName(toName);
  if (get(guildId, key)) throw new UserError(`“${key}” already exists. Choose another name.`);
  const copy = save(guildId, key, {
    title: source.title, body: source.body, footer: source.footer, tone: source.tone,
    linkLabel: source.link_label, linkUrl: source.link_url, actorId,
  });
  audit.record({ guildId, kind: 'template.duplicate', actorId, detail: { from: source.name, to: key } });
  return copy;
}

function remove(guildId, name, actorId) {
  const row = require_(guildId, name);
  db().prepare('DELETE FROM managed_messages WHERE template_id = ?').run(row.id);
  db().prepare('DELETE FROM message_templates WHERE id = ?').run(row.id);
  audit.record({ guildId, kind: 'template.delete', actorId, detail: { name: row.name } });
  return row;
}

/* ------------------------------------------------------------- rendering */

/** Render a template for a server (placeholders filled from `guild`). */
function render(row, guild = null) {
  const controls = row.link_label && row.link_url ? [ui.actionRow(ui.linkButton(row.link_url, row.link_label))] : [];
  const body = ui.message([layouts.card({
    eyebrow: false,
    title: fill(row.title, guild),
    description: '',
    sections: [{ body: fill(row.body, guild) }],
    controls,
    footer: fill(row.footer, guild),
    tone: row.tone || 'brand',
  })], { allowedMentions: { parse: [] } });
  const hash = crypto.createHash('sha256').update(JSON.stringify({ c: body.components, d: DESIGN_VERSION, r: RENDERER_VERSION })).digest('hex');
  return { body, hash };
}

async function publish(guild, name, channel, actorId) {
  const row = require_(guild.id, name);
  if (!channel?.isTextBased?.() || channel.guildId !== guild.id) throw new UserError('Choose a text channel from this server.');
  const me = guild.members.me;
  const missing = ['ViewChannel', 'SendMessages', 'EmbedLinks'].filter((perm) => !channel.permissionsFor(me)?.has(PermissionFlagsBits[perm]));
  if (missing.length) throw new UserError(`EREBUS needs ${missing.join(', ')} in <#${channel.id}>.`);
  const { body, hash } = render(row, guild);
  const message = await channel.send(body);
  const now = Date.now();
  db().prepare(`INSERT INTO managed_messages (guild_id, template_id, channel_id, message_id, content_hash, status, published_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'CURRENT', ?, ?, ?)`).run(guild.id, row.id, channel.id, message.id, hash, actorId, now, now);
  audit.record({ guildId: guild.id, kind: 'template.publish', actorId, channelId: channel.id, detail: { name: row.name, messageId: message.id } });
  return message;
}

/**
 * Bring every published copy in line with the template. With `repost`, a
 * copy whose message was deleted is posted again in its channel.
 */
async function refresh(guild, name, actorId, { repost = false } = {}) {
  const row = require_(guild.id, name);
  const { body, hash } = render(row, guild);
  const results = [];
  for (const copy of copies(row.id)) {
    let status;
    let error = null;
    try {
      const channel = await guild.channels.fetch(String(copy.channel_id)).catch(() => null);
      if (!channel) status = 'DESTINATION_INVALID';
      else {
        const message = await channel.messages.fetch({ message: String(copy.message_id), force: true }).catch((err) => (discordCode(err) === DISCORD_CODES.UNKNOWN_MESSAGE ? null : Promise.reject(err)));
        if (!message && repost) {
          const posted = await channel.send(body);
          db().prepare('UPDATE managed_messages SET message_id = ? WHERE id = ?').run(posted.id, copy.id);
          copy.message_id = posted.id;
          status = 'REPUBLISHED';
        } else if (!message) status = 'MESSAGE_DELETED';
        else if (copy.content_hash === hash) status = 'CURRENT';
        else {
          await message.edit({ components: body.components, flags: body.flags, allowedMentions: { parse: [] } });
          status = 'UPDATED';
        }
      }
    } catch (err) {
      status = discordCode(err) === DISCORD_CODES.MISSING_PERMISSIONS || discordCode(err) === DISCORD_CODES.MISSING_ACCESS ? 'ACCESS_DENIED' : 'FAILED_RETRYABLE';
      error = String(err?.message || err).slice(0, 200);
    }
    db().prepare('UPDATE managed_messages SET status = ?, last_error = ?, content_hash = CASE WHEN ? IN (\'UPDATED\', \'CURRENT\', \'REPUBLISHED\') THEN ? ELSE content_hash END, updated_at = ? WHERE id = ?')
      .run(status, error, status, hash, Date.now(), copy.id);
    results.push({ channelId: copy.channel_id, messageId: copy.message_id, status, error });
  }
  audit.record({ guildId: guild.id, kind: 'template.refresh', actorId, detail: { name: row.name, results: results.map((r) => r.status) } });
  return results;
}

// The form is opened by /template create or edit, but submitting it is its own
// interaction: the router checks the same Administrator floor again.
mod.modal('tpl', 'save', async ({ interaction, args }) => {
  const [name, tone = 'brand'] = args;
  const fields = (id) => interaction.fields.getTextInputValue(id) || '';
  const row = save(interaction.guildId, name, {
    title: fields('title'), body: fields('body'), footer: fields('footer'), tone,
    linkLabel: fields('link_label'), linkUrl: fields('link_url'), actorId: interaction.user.id,
  });
  const published = copies(row.id).length;
  await interaction.reply(layouts.noticeMessage({
    tone: 'success',
    title: `Template “${row.name}” saved`,
    body: published
      ? `${text.plural(published, 'published copy', 'published copies')} still show the old version. Run \`/template update name:${row.name}\` to refresh them.`
      : `Preview it with \`/template preview name:${row.name}\`, then publish it with \`/template publish\`.`,
  }));
}, { policy: 'admin' });

module.exports = {
  TONES, PLACEHOLDERS, get, list, copies, modal, save, duplicate, remove, render, publish, refresh, normaliseName, placeholdersIn,
  require: require_, manifest: mod.manifest,
};
