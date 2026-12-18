'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('giveaways');

const { drawWinners } = require('../utils/giveawayDraw');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const scheduler = require('../services/scheduler');
const interactions = require('../core/interactions');
const { setting } = require('../services/permissions');
const audit = require('../services/audit');
const logger = require('../core/logger');
const { parse: parseJson } = require('../utils/safeJson');

const BUTTON = (id) => new ActionRowBuilder().addComponents(
  new ButtonBuilder()
    .setCustomId(interactions.cid('gw', 'enter', id))
    .setLabel('Enter giveaway')
    .setStyle(ButtonStyle.Secondary),
);

function entries(id) {
  return db().prepare('SELECT COUNT(*) AS n FROM giveaway_entries WHERE giveaway_id = ?').get(id).n;
}

function eligible(member, requirements) {
  if (!requirements || !Object.keys(requirements).length) return { ok: true };
  if (requirements.roleId && !member.roles.cache.has(String(requirements.roleId))) {
    return { ok: false, reason: `You need <@&${requirements.roleId}> to enter.` };
  }
  if (requirements.minAccountAgeDays) {
    const age = (Date.now() - member.user.createdTimestamp) / 86_400_000;
    if (age < requirements.minAccountAgeDays) {
      return { ok: false, reason: `Your account must be at least ${requirements.minAccountAgeDays} days old.` };
    }
  }
  if (requirements.minMemberDays && member.joinedTimestamp) {
    const age = (Date.now() - member.joinedTimestamp) / 86_400_000;
    if (age < requirements.minMemberDays) {
      return { ok: false, reason: `You must have been here ${requirements.minMemberDays} days to enter.` };
    }
  }
  return { ok: true };
}

async function create({ client, guild, channelId, hostId, prize, description, durationMs, winners, requirements = {} }) {
  const channel = await guild.channels.fetch(String(channelId)).catch(() => null);
  if (!channel?.isTextBased?.()) throw new Error('Giveaway channel unavailable');

  const endsAt = Date.now() + durationMs;
  const embed = embeds.giveaway({ prize, description, hostId, endsAt, winners, entries: 0 });
  const message = await channel.send({ embeds: [embed], components: [BUTTON(0)] });

  const result = db()
    .prepare(
      `INSERT INTO giveaways (guild_id, channel_id, message_id, host_id, prize, description, winners, ends_at, requirements, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    )
    .run(guild.id, channel.id, message.id, hostId, prize, description || null, winners, endsAt, JSON.stringify(requirements), Date.now());

  await message.edit({ components: [BUTTON(result.lastInsertRowid)] });
  scheduler.schedule('giveaway.end', endsAt, { id: Number(result.lastInsertRowid), guildId: guild.id }, { guildId: guild.id });
  return { id: Number(result.lastInsertRowid), message, endsAt };
}

async function enter({ client, guild, member, id, reply }) {
  const giveaway = db().prepare('SELECT * FROM giveaways WHERE id = ? AND guild_id = ?').get(id, guild.id);
  if (!giveaway || giveaway.status !== 'active') {
    return reply({ embeds: [embeds.warning('That giveaway has already ended.')] });
  }
  const check = eligible(member, parseJson(giveaway.requirements, {}));
  if (!check.ok) return reply({ embeds: [embeds.warning(check.reason)] });

  try {
    db()
      .prepare('INSERT INTO giveaway_entries (giveaway_id, user_id, created_at) VALUES (?, ?, ?)')
      .run(giveaway.id, member.id, Date.now());
  } catch {
    return reply({ embeds: [embeds.info({ title: 'Already entered', description: 'You are in the draw — you only need to enter once.' })] });
  }

  const count = entries(giveaway.id);
  await refreshMessage(client, giveaway, count).catch((error) => logger.warn('Giveaway count refresh failed', error));
  return reply({ embeds: [embeds.success(`You are entered in **${giveaway.prize}**. Good luck.`)] });
}

async function refreshMessage(client, giveaway, count) {
  const channel = await client.channels.fetch(giveaway.channel_id).catch(() => null);
  if (!channel?.isTextBased?.()) return;
  const message = await channel.messages.fetch(giveaway.message_id).catch(() => null);
  if (!message) return;
  await message.edit({
    embeds: [
      embeds.giveaway({
        prize: giveaway.prize,
        description: giveaway.description,
        hostId: giveaway.host_id,
        endsAt: giveaway.ends_at,
        winners: giveaway.winners,
        entries: count,
      }),
    ],
  });
}

/** Ends a giveaway exactly once, however many times this is called. */
async function end(client, id, { reroll = false } = {}) {
  const giveaway = db().prepare('SELECT * FROM giveaways WHERE id = ?').get(id);
  if (!giveaway) return { ok: false, reason: 'That giveaway no longer exists.' };
  if (!reroll && giveaway.status !== 'active') return { ok: false, reason: 'That giveaway has already ended.' };

  const exclude = new Set(
    db().prepare('SELECT user_id FROM giveaway_winners WHERE giveaway_id = ? AND rerolled = 0').all(id).map((r) => r.user_id),
  );
  const entrants = db()
    .prepare('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ?')
    .all(id)
    .map((r) => r.user_id);
  const picked = drawWinners(entrants, giveaway.winners, exclude);

  if (!reroll) {
    const changed = db()
      .prepare(`UPDATE giveaways SET status = 'ended' WHERE id = ? AND status = 'active'`)
      .run(id).changes;
    if (!changed) return { ok: false, reason: 'That giveaway has already ended.' };
  }

  for (const userId of picked) {
    db().prepare('INSERT OR IGNORE INTO giveaway_winners (giveaway_id, user_id, rerolled, created_at) VALUES (?, ?, ?, ?)')
      .run(id, userId, reroll ? 1 : 0, Date.now());
  }

  const channel = await client.channels.fetch(giveaway.channel_id).catch(() => null);
  if (channel?.isTextBased?.()) {
    const message = await channel.messages.fetch(giveaway.message_id).catch(() => null);
    if (message) {
      await message.edit({
        embeds: [
          embeds
            .giveaway({
              prize: giveaway.prize,
              description: giveaway.description,
              hostId: giveaway.host_id,
              endsAt: giveaway.ends_at,
              winners: giveaway.winners,
              entries: entries(id),
            })
            .setFooter({ text: 'EREBUS • GIVEAWAY • ENDED' }),
        ],
        components: [],
      });
    }
    const announcement = picked.length
      ? `**${giveaway.prize}** — ${picked.map((u) => `<@${u}>`).join(', ')} ${picked.length === 1 ? 'wins' : 'win'}.`
      : `**${giveaway.prize}** ended with no valid entries.`;
    await channel.send({ embeds: [embeds.info({ section: 'GIVEAWAY', title: reroll ? 'REROLL' : 'WINNERS', description: announcement })] });
  }

  await audit.emit(client, {
    guildId: giveaway.guild_id,
    kind: 'giveaway',
    actorId: giveaway.host_id,
    embed: embeds.log({ title: reroll ? 'Giveaway rerolled' : 'Giveaway ended', description: giveaway.prize }),
  }).catch(() => {});

  return { ok: true, winners: picked };
}

mod.button('gw', 'enter', async ({ interaction, args, client, reply }) => {
  await enter({ client, guild: interaction.guild, member: interaction.member, id: Number(args[0]), reply });
});

mod.job('giveaway.end', async (payload, { client }) => {
  await end(client, Number(payload.id));
});

function active(guildId) {
  return db()
    .prepare(`SELECT * FROM giveaways WHERE guild_id = ? AND status = 'active' ORDER BY ends_at ASC`)
    .all(guildId);
}

module.exports = { create, enter, end, active, entries, eligible, BUTTON };

module.exports.manifest = mod.manifest;
