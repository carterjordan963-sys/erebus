'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('leveling');

const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const logger = require('../core/logger');
const { setting, setSetting, canManageRole, staffRoles } = require('../services/permissions');
const { isAutomaticMemberRole, hasElevatedPermissions } = require('../utils/rolePolicy');

/**
 * Leveling.
 *
 * XP is stored per member and levels are derived from it, so a formula change
 * never rewrites history. The cooldown lives in the database rather than in
 * memory: a restart must not hand out a fresh burst of XP.
 */
const DEFAULTS = {
  enabled: 1,
  message_xp: 15,
  message_cooldown: 60_000,
  voice_xp: 8,
  announce_channel: null,
  announce: 1,
};

function ensure(guildId) {
  const now = Date.now();
  db()
    .prepare(
      `INSERT INTO level_config (guild_id, enabled, message_xp, message_cooldown, voice_xp, announce_channel, announce, updated_at)
       VALUES (?, 1, 15, 60000, 8, NULL, 1, ?)
       ON CONFLICT (guild_id) DO NOTHING`,
    )
    .run(guildId, now);
  return config(guildId);
}

function config(guildId) {
  const row = db().prepare('SELECT * FROM level_config WHERE guild_id = ?').get(guildId);
  return row ? { ...DEFAULTS, ...row } : { ...DEFAULTS, guild_id: guildId };
}

function save(guildId, patch) {
  const current = ensure(guildId);
  const next = { ...current, ...patch };
  db()
    .prepare(
      `INSERT INTO level_config (guild_id, enabled, message_xp, message_cooldown, voice_xp, announce_channel, announce, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id) DO UPDATE SET
         enabled = excluded.enabled,
         message_xp = excluded.message_xp,
         message_cooldown = excluded.message_cooldown,
         voice_xp = excluded.voice_xp,
         announce_channel = excluded.announce_channel,
         announce = excluded.announce,
         updated_at = excluded.updated_at`,
    )
    .run(
      guildId,
      next.enabled ? 1 : 0,
      Number(next.message_xp),
      Number(next.message_cooldown),
      Number(next.voice_xp),
      next.announce_channel || null,
      next.announce ? 1 : 0,
      Date.now(),
    );
  return next;
}

/** XP required to move from `level` to `level + 1`. */
function xpForLevel(level) {
  return 5 * level * level + 50 * level + 100;
}

function progress(xp) {
  let level = 0;
  let remaining = Math.max(0, Number(xp) || 0);
  while (level < 500 && remaining >= xpForLevel(level)) {
    remaining -= xpForLevel(level);
    level += 1;
  }
  return { level, into: remaining, needed: xpForLevel(level) };
}

function row(guildId, userId) {
  return db().prepare('SELECT * FROM member_levels WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
}

function rank(guildId, userId) {
  const current = row(guildId, userId);
  if (!current) return null;
  const ahead = db()
    .prepare('SELECT COUNT(*) AS n FROM member_levels WHERE guild_id = ? AND xp > ?')
    .get(guildId, current.xp).n;
  return ahead + 1;
}

function leaderboard(guildId, limit = 10) {
  return db()
    .prepare('SELECT * FROM member_levels WHERE guild_id = ? ORDER BY xp DESC LIMIT ?')
    .all(guildId, limit);
}

function rewards(guildId, guild = null) {
  const memberRoleId = setting(guildId, 'roles.member', null);
  const staff = new Set(staffRoles(guildId, guild));
  return db().prepare('SELECT * FROM level_rewards WHERE guild_id = ? ORDER BY level ASC').all(guildId)
    .filter((reward) => {
      if (isAutomaticMemberRole(reward.role_id, memberRoleId) || staff.has(String(reward.role_id))) return false;
      const role = guild?.roles?.cache?.get?.(String(reward.role_id));
      return !guild || (role && !hasElevatedPermissions(role));
    });
}

function setReward(guildId, level, roleId, role = null, guild = null) {
  if (isAutomaticMemberRole(roleId, setting(guildId, 'roles.member', null))) {
    throw new Error('The automatic Member role is reserved for join assignment and cannot be used as a level reward.');
  }
  if (staffRoles(guildId, guild).includes(String(roleId))) {
    throw new Error('Staff roles must be assigned by authorized staff and cannot be level rewards.');
  }
  if (role && hasElevatedPermissions(role)) {
    throw new Error('Roles with moderation, administration, management or mass-mention permissions cannot be level rewards.');
  }
  db()
    .prepare(
      `INSERT INTO level_rewards (guild_id, level, role_id) VALUES (?, ?, ?)
       ON CONFLICT (guild_id, level) DO UPDATE SET role_id = excluded.role_id`,
    )
    .run(guildId, level, roleId);
}

function clearReward(guildId, level) {
  return db().prepare('DELETE FROM level_rewards WHERE guild_id = ? AND level = ?').run(guildId, level).changes > 0;
}

/**
 * Award XP and settle any level boundary crossed. Returns the change so callers
 * can announce it; role rewards are applied here because they must not depend on
 * the member having a message cached.
 */
async function addXp({ guild, userId, amount, messages = 0, voiceMinutes = 0, member = null }) {
  if (!amount || amount < 0) return null;
  ensure(guild.id);
  const current = row(guild.id, userId) || { xp: 0, level: 0, messages: 0, voice_minutes: 0 };
  const before = progress(current.xp).level;
  const xp = current.xp + amount;
  const next = progress(xp);
  const now = Date.now();

  db()
    .prepare(
      `INSERT INTO member_levels (guild_id, user_id, xp, level, messages, voice_minutes, last_message_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET
         xp = excluded.xp,
         level = excluded.level,
         messages = member_levels.messages + excluded.messages,
         voice_minutes = member_levels.voice_minutes + excluded.voice_minutes,
         last_message_at = excluded.last_message_at,
         updated_at = excluded.updated_at`,
    )
    .run(guild.id, userId, xp, next.level, messages, voiceMinutes, messages ? now : 0, now);

  if (next.level <= before) return { leveled: false, level: next.level, xp };

  const target = member || (await guild.members.fetch(userId).catch(() => null));
  if (target) {
    for (const reward of rewards(guild.id, guild)) {
      if (reward.level > next.level) break;
      if (target.roles.cache.has(reward.role_id)) continue;
      if (!canManageRole(guild, reward.role_id)) continue;
      await target.roles.add(reward.role_id, `Level ${reward.level} reward`).catch((error) => logger.warn('Level reward failed', error));
    }
  }

  const cfg = config(guild.id);
  if (cfg.announce) {
    const channelId = cfg.announce_channel;
    const channel = channelId ? await guild.channels.fetch(String(channelId)).catch(() => null) : null;
    if (channel?.isTextBased?.()) {
      await channel
        .send({
          embeds: [
            embeds.info({
              section: 'LEVELS',
              title: 'LEVEL UP',
              description: `<@${userId}> reached **level ${next.level}**.`,
            }),
          ],
        })
        .catch(() => {});
    }
  }

  return { leveled: true, level: next.level, xp };
}

/** Message XP with a per-member cooldown and trivial-message filtering. */
async function onMessage(message) {
  if (!message.guild || message.author?.bot) return;
  const cfg = config(message.guild.id);
  if (!cfg.enabled) return;
  if (!setting(message.guild.id, 'modules.leveling', true)) return;
  if (String(message.content || '').trim().length < 2) return;

  const current = row(message.guild.id, message.author.id);
  const now = Date.now();
  if (current && now - current.last_message_at < cfg.message_cooldown) {
    db()
      .prepare('UPDATE member_levels SET messages = messages + 1 WHERE guild_id = ? AND user_id = ?')
      .run(message.guild.id, message.author.id);
    return;
  }

  const amount = Math.max(1, cfg.message_xp + Math.floor(Math.random() * 5));
  await addXp({ guild: message.guild, userId: message.author.id, amount, messages: 1, member: message.member });
}

async function onVoice({ guild, member, minutes }) {
  const cfg = config(guild.id);
  if (!cfg.enabled || minutes < 1) return;
  if (!setting(guild.id, 'modules.leveling', true)) return;
  await addXp({ guild, userId: member.id, amount: minutes * cfg.voice_xp, voiceMinutes: minutes, member });
}

function profileEmbed(guild, userId) {
  const current = row(guild.id, userId);
  const total = current?.xp || 0;
  const view = progress(total);
  const filled = view.needed ? Math.round((view.into / view.needed) * 10) : 10;
  const bar = '▰'.repeat(Math.max(0, filled)) + '▱'.repeat(Math.max(0, 10 - filled));
  const position = rank(guild.id, userId);
  return embeds.info({
    section: 'LEVELS',
    title: 'MEMBER PROGRESS',
    description: `<@${userId}>`,
    fields: [
      { name: 'Level', value: String(view.level), inline: true },
      { name: 'Rank', value: position ? `#${position}` : '—', inline: true },
      { name: 'XP', value: `${view.into} / ${view.needed}`, inline: true },
      { name: 'Progress', value: `${bar}  **${Math.round((view.into / view.needed) * 100)}%**` },
      {
        name: 'Activity',
        value: `**${current?.messages || 0}** messages • **${current?.voice_minutes || 0}** voice minutes`,
      },
    ],
  });
}

function boardEmbed(guildId) {
  const rows = leaderboard(guildId, 10);
  if (!rows.length) {
    return embeds.info({ section: 'LEVELS', title: 'LEADERBOARD', description: 'No XP has been earned yet.' });
  }
  return embeds.info({
    section: 'LEVELS',
    title: 'LEADERBOARD',
    description: rows
      .map((entry, index) => {
        const view = progress(entry.xp);
        return `**${String(index + 1).padStart(2, '0')}** <@${entry.user_id}> — level **${view.level}** • ${entry.xp} XP`;
      })
      .join('\n'),
  });
}

function buildPanel(guildId, guild = null) {
  const cfg = config(guildId);
  const rows = rewards(guildId, guild);
  return {
    embeds: [
      embeds.panel({
        section: 'LEVELS',
        title: 'PROGRESSION',
        description:
          'Talking and spending time in voice earns XP. Levels are permanent, and eligible level milestones may unlock role rewards.\n\nUse `/level rank` to view your progress.',
        fields: [
          { name: 'Message XP', value: `${cfg.message_xp} per message, one every ${Math.round(cfg.message_cooldown / 1000)}s`, inline: true },
          { name: 'Voice XP', value: `${cfg.voice_xp} per minute`, inline: true },
          { name: 'Role rewards', value: rows.length ? rows.map((entry) => `Level ${entry.level} — <@&${entry.role_id}>`).join('\n') : 'None set yet.' },
        ],
      }),
    ],
  };
}

module.exports = {
  DEFAULTS,
  ensure,
  config,
  save,
  xpForLevel,
  progress,
  row,
  rank,
  leaderboard,
  rewards,
  setReward,
  clearReward,
  addXp,
  onMessage,
  onVoice,
  profileEmbed,
  boardEmbed,
  buildPanel,
};

/** Voice join times for voice XP. A restart clears it, costing one session. */
const voiceSessions = new Map();

mod.on(require('discord.js').Events.MessageCreate, (message) => {
  if (!message.guild || message.author?.bot) return undefined;
  return onMessage(message);
}, { priority: 10, label: 'leveling:message-xp' });

mod.on(require('discord.js').Events.GuildMemberRemove, (member) => {
  if (member.guild) voiceSessions.delete(`${member.guild.id}:${member.id}`);
}, { label: 'leveling:voice-cleanup' });

mod.on(require('discord.js').Events.VoiceStateUpdate, async (oldState, newState) => {
  const guild = newState.guild || oldState.guild;
  const member = newState.member || oldState.member;
  if (!guild || !member || member.user.bot) return;
  const key = `${guild.id}:${member.id}`;
  const left = oldState.channelId && oldState.channelId !== newState.channelId;
  const joined = newState.channelId && newState.channelId !== oldState.channelId;
  if (left) {
    const started = voiceSessions.get(key);
    voiceSessions.delete(key);
    if (started && Date.now() - started >= 60_000 && !oldState.selfDeaf && !oldState.serverDeaf) {
      await onVoice({ guild, member, minutes: Math.floor((Date.now() - started) / 60_000) });
    }
  }
  if (joined) voiceSessions.set(key, Date.now());
}, { label: 'leveling:voice-xp' });

module.exports.manifest = mod.manifest;
