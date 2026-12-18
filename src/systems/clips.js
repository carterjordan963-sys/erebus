'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('clips');

const { db } = require('../db/connection');
const { ModalBuilder, LabelBuilder, FileUploadBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const interactions = require('../core/interactions');
const ui = require('../services/components');
const embeds = require('../services/embeds');
const { setting } = require('../services/permissions');
const { PermissionFlagsBits } = require('discord.js');
const registry = require('../core/registry');
const audit = require('../services/audit');
const logger = require('../core/logger');
const submissionPrompts = require('../services/submissionPrompts');

const MAX_BYTES = 25 * 1024 * 1024;
const VIDEO = /^video\//i;
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.m4v']);
const COOLDOWN_MS = 60_000;

function destinationId(guildId) {
  return setting(guildId, 'channels.clips', null);
}

/**
 * Publish a clip. The attachment is re-uploaded rather than linked so the post
 * keeps working when the original CDN url expires.
 */
async function publish({ client, guild, member, attachment, description, game }) {
  if (!attachment) return { ok: false, reason: 'Attach a video file to the submission form.' };
  const lockKey = `clip-submit:${guild.id}:${member.id}`;
  if (!registry.claim(lockKey, 60_000)) {
    return { ok: false, reason: 'Your clip is already being submitted. Please wait for the current upload to finish.' };
  }

  try {
    const extension = require('node:path').extname(attachment.name || '').toLowerCase();
    const contentType = String(attachment.contentType || '').toLowerCase();
    const validType = VIDEO.test(contentType) || ((!contentType || contentType === 'application/octet-stream') && VIDEO_EXTENSIONS.has(extension));
    if (!validType || !VIDEO_EXTENSIONS.has(extension)) {
      return { ok: false, reason: 'That file is not a supported video. Choose an MP4, MOV, WEBM or M4V clip.' };
    }
    if (!Number.isFinite(Number(attachment.size)) || attachment.size <= 0 || attachment.size > MAX_BYTES) {
      return { ok: false, reason: 'That clip must be between 1 byte and 25 MB. Trim it and try again.' };
    }

    const recent = db()
      .prepare(`SELECT COUNT(*) AS n FROM clips WHERE guild_id = ? AND author_id = ? AND created_at > ?`)
      .get(guild.id, member.id, Date.now() - COOLDOWN_MS).n;
    if (recent) return { ok: false, reason: 'You just posted a clip. Give it a minute before the next one.' };

    const channelId = destinationId(guild.id);
    if (!channelId) return { ok: false, reason: 'Clips are not configured yet. An administrator can choose the destination in `/control`.' };

    const channel = await guild.channels.fetch(String(channelId)).catch(() => null);
    if (!channel?.isTextBased?.() || channel.isDMBased?.()) return { ok: false, reason: 'The configured clips channel is unavailable. Tell an administrator.' };
    const botMember = guild.members.me;
    const permissions = channel.permissionsFor(botMember);
    const required = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles];
    if (!permissions || required.some((permission) => !permissions.has(permission))) {
      return { ok: false, reason: 'EREBUS is missing View Channel, Send Messages, Embed Links or Attach Files in the clips channel. Ask an administrator to fix its channel permissions.' };
    }

    const embed = embeds.clip({ description, authorId: member.id, game, name: attachment.name });
    let message;
    try {
      message = await channel.send({
        embeds: [embed],
        files: [{ attachment: attachment.url, name: attachment.name }],
        allowedMentions: { parse: [] },
      });
      db()
        .prepare(
          `INSERT INTO clips (guild_id, channel_id, message_id, author_id, attachment, description, game, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?)`,
        )
        .run(guild.id, channel.id, message.id, member.id, attachment.url, description, game || null, Date.now());
    } catch (error) {
      if (message) await message.delete('Clip record could not be saved; removing the untracked post').catch(() => {});
      logger.error('Clip publication failed before it could be recorded', error);
      return { ok: false, reason: 'The clip could not be published and recorded. Nothing was posted; please try again.' };
    }

    audit
      .emit(client, {
        guildId: guild.id,
        kind: 'clip',
        actorId: member.id,
        channelId: channel.id,
        embed: embeds.log({
          title: 'Clip published',
          fields: [
            { name: 'Member', value: `<@${member.id}>`, inline: true },
            { name: 'Channel', value: `<#${channel.id}>`, inline: true },
          ],
        }),
      })
      .catch((error) => logger.warn('Clip audit failed', error));

    await submissionPrompts.postPrompt(channel, 'clips');
    return { ok: true, message, channel };
  } finally {
    registry.release(lockKey);
  }
}

function buildSubmitModal() {
  return new ModalBuilder()
    .setCustomId(interactions.cid('clip', 'submit'))
    .setTitle('Submit to EREBUS media')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Your clip')
        .setDescription('One video · MP4, MOV, WEBM or M4V · 25 MB maximum')
        .setFileUploadComponent(
          new FileUploadBuilder()
            .setCustomId('clip')
            .setMinValues(1)
            .setMaxValues(1)
            .setRequired(true)
            .addFileTypes('video'),
        ),
      new LabelBuilder()
        .setLabel('Caption')
        .setDescription('Give the moment some context')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('description')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('What happened in this clip?')
            .setMinLength(4)
            .setMaxLength(400)
            .setRequired(true),
        ),
      new LabelBuilder()
        .setLabel('Game or category')
        .setDescription('Optional · up to 60 characters')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('game')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Game, event or category')
            .setMaxLength(60)
            .setRequired(false),
        ),
    );
}

mod.button('clip', 'open', async ({ interaction }) => {
  if (!interaction.guild) throw new Error('Clip submissions must start in a server.');
  await interaction.showModal(buildSubmitModal());
});

mod.modal('clip', 'submit', async ({ interaction, client }) => {
  await interaction.deferReply({ ephemeral: true });
  const uploads = interaction.fields.getUploadedFiles('clip', true);
  const attachment = [...uploads.values()][0];
  const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  if (!member) {
    return interaction.editReply({ embeds: [embeds.error('I could not verify your server membership. Please try again.')] });
  }

  const result = await publish({
    client,
    guild: interaction.guild,
    member,
    attachment,
    description: interaction.fields.getTextInputValue('description').trim(),
    game: interaction.fields.getTextInputValue('game')?.trim() || null,
  });

  if (!result.ok) {
    return interaction.editReply({ embeds: [embeds.error(result.reason)] });
  }
  return interaction.editReply({
    embeds: [embeds.success(`Your clip is now live in <#${result.channel.id}>. The original video is attached to the post.`, 'Clip published')],
  });
});

function stats(guildId) {
  const total = db().prepare('SELECT COUNT(*) AS n FROM clips WHERE guild_id = ?').get(guildId).n;
  const week = db()
    .prepare('SELECT COUNT(*) AS n FROM clips WHERE guild_id = ? AND created_at > ?')
    .get(guildId, Date.now() - 7 * 86_400_000).n;
  return { total, week };
}

module.exports = { publish, stats, destinationId, MAX_BYTES, buildSubmitModal };

module.exports.manifest = mod.manifest;
