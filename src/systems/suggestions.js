'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('suggestions');

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const interactions = require('../core/interactions');
const { setting } = require('../services/permissions');
const submissionPrompts = require('../services/submissionPrompts');

const STATUS_LABELS = {
  pending: 'Pending',
  review: 'Under review',
  approved: 'Approved',
  denied: 'Denied',
  implemented: 'Implemented',
};

function summary(row) {
  const up = db().prepare('SELECT COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = ? AND vote = 1').get(row.id).n;
  const down = db().prepare('SELECT COUNT(*) AS n FROM suggestion_votes WHERE suggestion_id = ? AND vote = -1').get(row.id).n;
  return { up, down };
}

function build(row) {
  const { up, down } = summary(row);
  const fields = [
    { name: 'Status', value: STATUS_LABELS[row.status] || row.status, inline: true },
    { name: 'Submitted by', value: `<@${row.author_id}>`, inline: true },
    { name: 'Votes', value: `${up} for • ${down} against`, inline: true },
  ];
  if (row.details) fields.push({ name: 'Additional detail', value: row.details });
  if (row.staff_response) fields.push({ name: 'STAFF RESPONSE', value: String(row.staff_response).slice(0, 1024) });
  return {
    embeds: [
      embeds.compose({
        kind: 'submission',
        section: 'SUGGESTIONS',
        title: row.title,
        description: row.body,
        fields,
        footerNote: `SUGGESTION #${row.id}`,
      }),
    ],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(interactions.cid('suggest', 'vote', row.id, 'up')).setLabel(`For ${up}`).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(interactions.cid('suggest', 'vote', row.id, 'down')).setLabel(`Against ${down}`).setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

mod.button('suggest', 'open', async ({ interaction }) => {
  const modal = new ModalBuilder()
    .setCustomId(interactions.cid('suggest', 'submit'))
    .setTitle('New suggestion')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('title').setLabel('Title').setMaxLength(90).setStyle(TextInputStyle.Short).setRequired(true),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('body').setLabel('What should change?').setMaxLength(1200).setStyle(TextInputStyle.Paragraph).setRequired(true),
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('details').setLabel('Anything else (optional)').setMaxLength(400).setStyle(TextInputStyle.Paragraph).setRequired(false),
      ),
    );
  await interaction.showModal(modal);
});

mod.modal('suggest', 'submit', async ({ interaction, client }) => {
  await interaction.deferReply({ ephemeral: true }).catch(() => {});
  const channelId = setting(interaction.guild.id, 'channels.suggestions', null);
  const channel = channelId ? await interaction.guild.channels.fetch(String(channelId)).catch(() => null) : null;
  if (!channel?.isTextBased?.()) {
    return interaction.editReply({ embeds: [embeds.error('Suggestions are not configured yet. Ask an administrator.')] });
  }

  const title = interaction.fields.getTextInputValue('title').trim();
  const body = interaction.fields.getTextInputValue('body').trim();
  const details = interaction.fields.getTextInputValue('details')?.trim() || null;

  const result = db()
    .prepare(
      `INSERT INTO suggestions (guild_id, channel_id, author_id, title, body, details, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .run(interaction.guild.id, channel.id, interaction.user.id, title, body, details, Date.now());

  const row = db().prepare('SELECT * FROM suggestions WHERE id = ?').get(result.lastInsertRowid);
  const message = await channel.send(build(row));
  db().prepare('UPDATE suggestions SET message_id = ? WHERE id = ?').run(message.id, row.id);
  await submissionPrompts.postPrompt(channel, 'suggestions');
  await interaction.editReply({ embeds: [embeds.success(`Posted as suggestion **#${row.id}**.`)] });
});

mod.button('suggest', 'vote', async ({ interaction, args, reply }) => {
  const id = Number(args[0]);
  const vote = args[1] === 'up' ? 1 : -1;
  const row = db().prepare('SELECT * FROM suggestions WHERE id = ?').get(id);
  if (!row) return reply({ embeds: [embeds.warning('That suggestion is gone.')] });

  const existing = db()
    .prepare('SELECT vote FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?')
    .get(id, interaction.user.id);

  if (existing && existing.vote === vote) {
    db().prepare('DELETE FROM suggestion_votes WHERE suggestion_id = ? AND user_id = ?').run(id, interaction.user.id);
  } else {
    db()
      .prepare(
        `INSERT INTO suggestion_votes (suggestion_id, user_id, vote, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (suggestion_id, user_id) DO UPDATE SET vote = excluded.vote, created_at = excluded.created_at`,
      )
      .run(id, interaction.user.id, vote, Date.now());
  }

  const fresh = db().prepare('SELECT * FROM suggestions WHERE id = ?').get(id);
  await interaction.update(build(fresh)).catch(() => {});
});

async function setStatus(client, guildId, id, status, staffResponse = null) {
  const row = db().prepare('SELECT * FROM suggestions WHERE guild_id = ? AND id = ?').get(String(guildId), Number(id));
  if (!row) return { ok: false };
  const nextStatus = status || row.status;
  db().prepare('UPDATE suggestions SET status = ?, staff_response = COALESCE(?, staff_response) WHERE guild_id = ? AND id = ?').run(nextStatus, staffResponse ? String(staffResponse).slice(0, 1000) : null, String(guildId), Number(id));
  const channel = await client.channels.fetch(row.channel_id).catch(() => null);
  const message = channel?.isTextBased?.() && row.message_id ? await channel.messages.fetch(row.message_id).catch(() => null) : null;
  const updated = { ...row, status: nextStatus, staff_response: staffResponse || row.staff_response || null };
  if (message) await message.edit(build(updated)).catch(() => {});
  if (staffResponse || nextStatus !== row.status) {
    const author = await client.users.fetch(row.author_id).catch(() => null);
    await author?.send({ embeds: [embeds.info({ section: 'COMMUNITY IDEAS', title: 'An update on your suggestion', description: `**${row.title}** is now **${STATUS_LABELS[nextStatus] || nextStatus}**.${staffResponse ? `\n\n**Team response**\n${String(staffResponse).slice(0, 900)}` : ''}`, footerNote: `SUGGESTION #${row.id}` })] }).catch(() => {});
  }
  return { ok: true, row: updated };
}

module.exports = { build, setStatus, STATUS_LABELS };

module.exports.manifest = mod.manifest;
