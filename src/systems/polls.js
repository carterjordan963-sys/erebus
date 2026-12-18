'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('polls');

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const interactions = require('../core/interactions');
const scheduler = require('../services/scheduler');
const { parse: parseJson } = require('../utils/safeJson');

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

function counts(pollId) {
  const rows = db()
    .prepare('SELECT option, COUNT(*) AS n FROM poll_votes WHERE poll_id = ? GROUP BY option')
    .all(pollId);
  const out = {};
  for (const row of rows) out[row.option] = row.n;
  return out;
}

function build(poll) {
  const options = parseJson(poll.options, []);
  const tally = counts(poll.id);
  const total = Object.values(tally).reduce((sum, n) => sum + n, 0);
  const lines = options.map((label, index) => {
    const n = tally[index] || 0;
    const share = total ? Math.round((n / total) * 100) : 0;
    return `**${LETTERS[index]}** ${label} — ${n} vote${n === 1 ? '' : 's'} (${share}%)`;
  });
  return {
    embeds: [
      embeds.compose({
        kind: 'info',
        section: 'POLL',
        title: poll.question,
        description: lines.join('\n'),
        fields: [
          { name: 'Total votes', value: String(total), inline: true },
          { name: 'Status', value: poll.closed ? 'Closed' : poll.ends_at ? `Closes <t:${Math.floor(poll.ends_at / 1000)}:R>` : 'Open', inline: true },
        ],
        footerNote: `POLL #${poll.id}`,
      }),
    ],
    components: poll.closed
      ? []
      : [
          new ActionRowBuilder().addComponents(
            options.slice(0, 5).map((label, index) =>
              new ButtonBuilder()
                .setCustomId(interactions.cid('poll', 'vote', poll.id, index))
                .setLabel(`${LETTERS[index]} • ${label}`.slice(0, 80))
                .setStyle(ButtonStyle.Secondary),
            ),
          ),
        ],
  };
}

async function create({ client, guild, channelId, authorId, question, options, durationMs }) {
  const channel = await guild.channels.fetch(String(channelId)).catch(() => null);
  if (!channel?.isTextBased?.()) throw new Error('Poll channel unavailable');
  const endsAt = durationMs ? Date.now() + durationMs : null;

  const result = db()
    .prepare(
      `INSERT INTO polls (guild_id, channel_id, author_id, question, options, ends_at, closed, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
    )
    .run(guild.id, channel.id, authorId, question, JSON.stringify(options), endsAt, Date.now());

  const poll = db().prepare('SELECT * FROM polls WHERE id = ?').get(result.lastInsertRowid);
  const message = await channel.send(build(poll));
  db().prepare('UPDATE polls SET message_id = ? WHERE id = ?').run(message.id, poll.id);
  if (endsAt) scheduler.schedule('poll.end', endsAt, { id: poll.id, guildId: guild.id }, { guildId: guild.id });
  return { id: poll.id, message };
}

async function close(client, id) {
  const poll = db().prepare('SELECT * FROM polls WHERE id = ?').get(id);
  if (!poll || poll.closed) return { ok: false };
  const changed = db().prepare('UPDATE polls SET closed = 1 WHERE id = ? AND closed = 0').run(id).changes;
  if (!changed) return { ok: false };
  const channel = await client.channels.fetch(poll.channel_id).catch(() => null);
  const message = channel && poll.message_id ? await channel.messages.fetch(poll.message_id).catch(() => null) : null;
  if (message) await message.edit(build({ ...poll, closed: 1 })).catch(() => {});
  return { ok: true };
}

mod.button('poll', 'vote', async ({ interaction, args, reply }) => {
  const id = Number(args[0]);
  const option = Number(args[1]);
  const poll = db().prepare('SELECT * FROM polls WHERE id = ?').get(id);
  if (!poll) return reply({ embeds: [embeds.warning('That poll is gone.')] });
  if (poll.closed || (poll.ends_at && poll.ends_at <= Date.now())) {
    return reply({ embeds: [embeds.warning('That poll has closed.')] });
  }

  db()
    .prepare(
      `INSERT INTO poll_votes (poll_id, user_id, option, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (poll_id, user_id) DO UPDATE SET option = excluded.option, created_at = excluded.created_at`,
    )
    .run(id, interaction.user.id, option, Date.now());

  const options = JSON.parse(poll.options);
  await interaction.update(build(poll)).catch(() => {});
  await reply({ embeds: [embeds.success(`Vote counted: **${options[option]}**. You can change it while the poll is open.`)] });
});

mod.job('poll.end', async (payload, { client }) => {
  await close(client, Number(payload.id));
});

module.exports = { create, close, build, LETTERS };

module.exports.manifest = mod.manifest;
