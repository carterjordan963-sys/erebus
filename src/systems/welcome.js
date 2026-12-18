'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('welcome');

const { db } = require('../db/connection');
const { setting } = require('../services/permissions');
const logger = require('../core/logger');
const ui = require('../ui/components');
const layouts = require('../ui/layouts');
const text = require('../ui/text');

const DEFAULT_GREETING = "We're glad you're here. Make yourself at home.";

function interpolate(template, member) {
  // Names are member-chosen, so they are escaped before entering markdown.
  const displayName = text.escape(member.displayName || member.user.globalName || member.user.username);
  // Keep the greeting name-only. The mention line above it is the one and
  // only allowed mention, so custom templates cannot accidentally ping twice.
  return String(template || '')
    .replaceAll(`<@${member.id}>`, displayName)
    .replaceAll(`<@!${member.id}>`, displayName)
    .replaceAll('{server}', text.escape(member.guild.name))
    .replaceAll('{member}', displayName)
    .replaceAll('{username}', text.escape(member.user.username))
    .replaceAll('{memberCount}', String(member.guild.memberCount || '—'));
}

function greeting(member) {
  const custom = setting(member.guild.id, 'welcome.message', null);
  return interpolate(custom || DEFAULT_GREETING, member).trim().slice(0, 280) || DEFAULT_GREETING;
}

/** The welcome card: the member's mention, the greeting and their avatar. */
function card(member, { test = false } = {}) {
  return layouts.card({
    eyebrow: test ? 'Welcome preview' : 'Community',
    title: 'Welcome to EREBUS',
    description: `<@${member.id}>\n${greeting(member)}`,
    iconUrl: member.user.displayAvatarURL?.({ size: 128 }) || '',
    tone: 'brand',
  });
}

function payload(member, { test = false } = {}) {
  // Components V2 text pings as allowed here: the new member, nobody else.
  return ui.message([card(member, { test })], { allowedMentions: { parse: [], users: [String(member.id)] } });
}

/**
 * Deliver exactly once per join event. Failed delivery releases its idempotency
 * key, so a later retry can succeed instead of silently losing the greeting.
 */
async function deliver(member, { test = false } = {}) {
  if (!member?.guild || !member.user) throw new TypeError('A guild member is required to deliver a welcome.');
  if (member.user.bot && !test) return { ok: false, skipped: 'bot' };

  const guildId = member.guild.id;
  if (!test && setting(guildId, 'welcome.enabled', true) === false) {
    return { ok: false, skipped: 'disabled' };
  }

  // EREBUS welcomes are channel-only. An absent destination is a setup issue,
  // never permission to DM a member unexpectedly.
  const channelId = setting(guildId, 'channels.welcome', null);
  if (!channelId) return { ok: false, skipped: 'not-configured' };

  const kind = test ? `test:${Date.now()}` : `join:${member.joinedTimestamp || 'unknown'}`;
  if (!test) {
    try {
      db()
        .prepare('INSERT INTO welcome_deliveries (guild_id, user_id, kind, created_at) VALUES (?, ?, ?, ?)')
        .run(guildId, member.id, kind, Date.now());
    } catch {
      return { ok: false, skipped: 'duplicate' };
    }
  }

  try {
    const channel = await member.guild.channels.fetch(String(channelId)).catch(() => null);
    if (!channel) throw new Error(`Configured welcome channel ${channelId} is missing or inaccessible. The greeting was not redirected to DMs.`);
    if (![0, 5].includes(channel.type) || channel.guild?.id !== guildId) {
      throw new Error(`Configured welcome destination ${channelId} is not a text or announcement channel in this server.`);
    }
    const botMember = member.guild.members.me;
    if (!botMember) throw new Error('EREBUS could not resolve its server member. Check that the bot is still a member of this server.');
    const required = ['ViewChannel', 'SendMessages', 'EmbedLinks'];
    const missing = required.filter((permission) => !channel.permissionsFor(botMember)?.has(permission));
    if (missing.length) throw new Error(`Missing bot permissions in <#${channel.id}>: ${missing.join(', ')}.`);

    const message = await channel.send(payload(member, { test }));
    if (!test) {
      db()
        .prepare('UPDATE welcome_deliveries SET message_id = ? WHERE guild_id = ? AND user_id = ? AND kind = ?')
        .run(message.id, guildId, member.id, kind);
    }
    return { ok: true, message, destination: 'channel', channelId: channel.id };
  } catch (error) {
    if (!test) {
      db().prepare('DELETE FROM welcome_deliveries WHERE guild_id = ? AND user_id = ? AND kind = ?')
        .run(guildId, member.id, kind);
    }
    throw error;
  }
}

async function onJoin(member) {
  return deliver(member).catch((error) => logger.warn('Welcome delivery failed', error));
}

function buildPreview(member) {
  return payload(member, { test: true });
}

module.exports = { onJoin, deliver, card, buildPreview, payload, interpolate };

mod.on(require('discord.js').Events.GuildMemberAdd, (member) => onJoin(member), { priority: 50, label: 'welcome:greet' });

module.exports.manifest = mod.manifest;
