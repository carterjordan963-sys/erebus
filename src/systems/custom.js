'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('custom');

const { db } = require('../db/connection');
const { setting, levelOf, LEVELS } = require('../services/permissions');
const { UserError } = require('../services/permissions');
const logger = require('../core/logger');

/**
 * Custom commands and autoresponders.
 *
 * Both are server-scoped rows. Prefix commands are matched exactly and
 * autoresponders are substring triggers, so a trigger like "help" cannot fire on
 * "helpful" being typed twice in a row — each channel has its own cooldown and
 * the bot never answers itself.
 */
const cooldowns = new Map();

function prefix(guildId) {
  return String(setting(guildId, 'custom.prefix', '!') || '!').slice(0, 3);
}

function command(guildId, name) {
  return db().prepare('SELECT * FROM custom_commands WHERE guild_id = ? AND name = ?').get(guildId, String(name).toLowerCase());
}

function addCommand(guildId, { name, body, restricted = 0, createdBy }) {
  const clean = String(name).toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!clean) throw new UserError('Use letters, numbers, dashes or underscores for the name.');
  db()
    .prepare(
      `INSERT INTO custom_commands (guild_id, name, body, restricted, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, name) DO UPDATE SET
         body = excluded.body, restricted = excluded.restricted`,
    )
    .run(guildId, clean, body, restricted ? 1 : 0, createdBy, Date.now());
  return clean;
}

function removeCommand(guildId, name) {
  return db().prepare('DELETE FROM custom_commands WHERE guild_id = ? AND name = ?').run(guildId, String(name).toLowerCase()).changes > 0;
}

function listCommands(guildId) {
  return db().prepare('SELECT * FROM custom_commands WHERE guild_id = ? ORDER BY name').all(guildId);
}

function addResponder(guildId, trigger, body) {
  const clean = String(trigger).toLowerCase().trim().slice(0, 100);
  if (!clean) throw new UserError('A trigger needs at least one character.');
  db()
    .prepare(
      `INSERT INTO autoresponders (guild_id, trigger, body, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (guild_id, trigger) DO UPDATE SET body = excluded.body`,
    )
    .run(guildId, clean, body, Date.now());
  return clean;
}

function removeResponder(guildId, trigger) {
  return db().prepare('DELETE FROM autoresponders WHERE guild_id = ? AND trigger = ?').run(guildId, String(trigger).toLowerCase()).changes > 0;
}

function responders(guildId) {
  return db().prepare('SELECT * FROM autoresponders WHERE guild_id = ? ORDER BY length(trigger) DESC').all(guildId);
}

function render(body, { guild, member, message }) {
  return String(body || '')
    .replace(/\{user\}/g, member ? `<@${member.id}>` : '')
    .replace(/\{name\}/g, member?.user?.username || '')
    .replace(/\{server\}/g, guild?.name || '')
    .replace(/\{channel\}/g, message?.channel ? `<#${message.channel.id}>` : '');
}

function cooled(key, ms) {
  const now = Date.now();
  const until = cooldowns.get(key);
  if (until && until > now) return false;
  cooldowns.set(key, now + ms);
  return true;
}

async function onMessage(message) {
  if (!message.guild || message.author?.bot) return;
  if (!setting(message.guild.id, 'modules.custom', true)) return;
  const content = String(message.content || '');
  if (!content) return;

  const p = prefix(message.guild.id);
  if (p && content.startsWith(p)) {
    const name = content.slice(p.length).trim().split(/\s+/)[0]?.toLowerCase();
    const row = name ? command(message.guild.id, name) : null;
    if (row) {
      if (row.restricted && levelOf(message.member, message.guild) < LEVELS.staff) return;
      if (!cooled(`cmd:${message.guild.id}:${message.author.id}:${row.name}`, 3_000)) return;
      await message.channel.send({ content: render(row.body, { guild: message.guild, member: message.member, message }), allowedMentions: { parse: ['users'] } }).catch(() => {});
      return;
    }
  }

  const rows = responders(message.guild.id);
  if (!rows.length) return;
  const body = content.toLowerCase();
  for (const row of rows) {
    if (!body.includes(row.trigger)) continue;
    if (!cooled(`auto:${message.guild.id}:${message.channelId}:${row.trigger}`, 15_000)) return;
    await message.channel.send({ content: render(row.body, { guild: message.guild, member: message.member, message }), allowedMentions: { parse: ['users'] } }).catch((error) => logger.warn('Autoresponder failed', error));
    return;
  }
}

module.exports = {
  prefix,
  command,
  addCommand,
  removeCommand,
  listCommands,
  addResponder,
  removeResponder,
  responders,
  render,
  onMessage,
};

mod.on(require('discord.js').Events.MessageCreate, (message) => {
  if (!message.guild || message.author?.bot) return undefined;
  return onMessage(message);
}, { priority: 5, label: 'custom:commands' });

module.exports.manifest = mod.manifest;
