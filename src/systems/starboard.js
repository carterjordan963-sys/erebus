'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('starboard');

const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const logger = require('../core/logger');
const { setting } = require('../services/permissions');
const { truncate } = require('../utils/format');

/**
 * Starboard.
 *
 * One row per source message means a popular message can never be posted twice,
 * even across restarts. Counts stored in the row are the source of truth for the
 * embed, so a burst of reactions cannot race two posts into the channel.
 */
function config(guildId) {
  return (
    db().prepare('SELECT * FROM starboard_config WHERE guild_id = ?').get(guildId) || {
      guild_id: guildId,
      channel_id: null,
      emoji: '⭐',
      threshold: 3,
      enabled: 1,
    }
  );
}

function save(guildId, patch) {
  const current = config(guildId);
  const next = { ...current, ...patch };
  db()
    .prepare(
      `INSERT INTO starboard_config (guild_id, channel_id, emoji, threshold, enabled, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id) DO UPDATE SET
         channel_id = excluded.channel_id,
         emoji = excluded.emoji,
         threshold = excluded.threshold,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
    )
    .run(guildId, next.channel_id || null, next.emoji || '⭐', Number(next.threshold) || 3, next.enabled ? 1 : 0, Date.now());
  return next;
}

function entry(guildId, messageId) {
  return db().prepare('SELECT * FROM starboard_entries WHERE guild_id = ? AND message_id = ?').get(guildId, messageId);
}

function matches(reaction, emoji) {
  if (!emoji) return false;
  if (reaction.emoji.id) return String(reaction.emoji.id) === String(emoji);
  return reaction.emoji.name === emoji;
}

function starEmbed(message, count, threshold) {
  const embed = embeds.compose({
    kind: 'panel',
    section: 'STARBOARD',
    title: 'HIGHLIGHTED MESSAGE',
    description: truncate(message.content || '*No text content*', 1500),
    author: message.author ? { name: message.author.tag, iconURL: message.author.displayAvatarURL({ size: 128 }) } : undefined,
    fields: [
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Stars', value: `${count} / ${threshold}`, inline: true },
      { name: 'Source', value: `[Jump to message](${message.url})`, inline: true },
    ],
  });
  const image = [...(message.attachments?.values?.() || [])].find((file) => /\.(png|jpe?g|gif|webp)$/i.test(file.name || ''));
  if (image) embed.setImage(image.url);
  return embed;
}

async function refresh(client, row, message, { removeIfBelow = false } = {}) {
  const cfg = config(row.guild_id);
  const channel = await client.channels.fetch(String(cfg.channel_id)).catch(() => null);
  if (!channel?.isTextBased?.()) return false;

  const starMessage = row.star_message_id ? await channel.messages.fetch(String(row.star_message_id)).catch(() => null) : null;

  if (removeIfBelow && row.count < cfg.threshold) {
    if (starMessage) await starMessage.delete().catch(() => {});
    db().prepare('DELETE FROM starboard_entries WHERE guild_id = ? AND message_id = ?').run(row.guild_id, row.message_id);
    return false;
  }

  const embed = starEmbed(message, row.count, cfg.threshold);
  if (starMessage) {
    await starMessage.edit({ embeds: [embed], components: [] }).catch(() => {});
    return true;
  }

  const posted = await channel.send({ embeds: [embed] }).catch(() => null);
  if (posted) {
    db()
      .prepare('UPDATE starboard_entries SET star_message_id = ? WHERE guild_id = ? AND message_id = ?')
      .run(posted.id, row.guild_id, row.message_id);
  }
  return Boolean(posted);
}

async function onReactionAdd(reaction, user) {
  if (reaction.partial) {
    reaction = await reaction.fetch().catch(() => null);
    if (!reaction) return;
  }
  if (user?.bot) return;
  const guild = reaction.message?.guild;
  if (!guild) return;
  const cfg = config(guild.id);
  if (!cfg.enabled || !cfg.channel_id) return;
  if (!setting(guild.id, 'modules.starboard', true)) return;
  if (!matches(reaction, cfg.emoji)) return;

  const message = reaction.message.partial ? await reaction.message.fetch().catch(() => null) : reaction.message;
  if (!message || message.author?.bot) return;
  if (String(message.channelId) === String(cfg.channel_id)) return;

  const full = message.reactions.cache.get(reaction.emoji.id || reaction.emoji.name) || reaction;
  const count = full.count || 1;
  if (count < cfg.threshold) return;

  const existing = entry(guild.id, message.id);
  if (existing) {
    if (count === existing.count) return;
    db()
      .prepare('UPDATE starboard_entries SET count = ? WHERE guild_id = ? AND message_id = ?')
      .run(count, guild.id, message.id);
    await refresh(reaction.client, { ...existing, count }, message);
    return;
  }

  db()
    .prepare(
      `INSERT INTO starboard_entries (guild_id, message_id, channel_id, author_id, count, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(guild.id, message.id, message.channelId, message.author.id, count, Date.now());

  await refresh(reaction.client, entry(guild.id, message.id), message).catch((error) => logger.warn('Starboard post failed', error));
}

async function onReactionRemove(reaction, user) {
  if (reaction.partial) {
    reaction = await reaction.fetch().catch(() => null);
    if (!reaction) return;
  }
  if (user?.bot) return;
  const guild = reaction.message?.guild;
  if (!guild) return;
  const cfg = config(guild.id);
  if (!cfg.enabled || !cfg.channel_id || !matches(reaction, cfg.emoji)) return;

  const message = reaction.message.partial ? await reaction.message.fetch().catch(() => null) : reaction.message;
  if (!message) return;
  const existing = entry(guild.id, message.id);
  if (!existing) return;

  // reaction.count is already the count after this removal; the cached message
  // may not have hydrated reactions at all, so never trust the cache here.
  const count = Math.max(0, Number(reaction.count ?? existing.count));
  db().prepare('UPDATE starboard_entries SET count = ? WHERE guild_id = ? AND message_id = ?').run(count, guild.id, message.id);
  await refresh(reaction.client, { ...existing, count }, message, { removeIfBelow: true }).catch(() => {});
}

module.exports = { config, save, entry, starEmbed, refresh, onReactionAdd, onReactionRemove, matches };

mod.on(require('discord.js').Events.MessageReactionAdd, (reaction, user) => onReactionAdd(reaction, user), { label: 'starboard:add' });
mod.on(require('discord.js').Events.MessageReactionRemove, (reaction, user) => onReactionRemove(reaction, user), { label: 'starboard:remove' });

module.exports.manifest = mod.manifest;
