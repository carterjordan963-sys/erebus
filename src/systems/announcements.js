'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('announcements');

const embeds = require('../services/embeds');
const scheduler = require('../services/scheduler');
const audit = require('../services/audit');

function buildAnnouncement({ title, body, authorId, footer }) {
  return embeds.compose({
    kind: 'info',
    section: 'ANNOUNCEMENT',
    title: title || 'ANNOUNCEMENT',
    description: body,
    footerNote: footer || 'ANNOUNCEMENT',
    fields: authorId ? [{ name: 'Posted by', value: `<@${authorId}>`, inline: true }] : [],
    timestamp: true,
  });
}

async function publish({ client, guild, channelId, title, body, authorId }) {
  const channel = await guild.channels.fetch(String(channelId)).catch(() => null);
  if (!channel?.isTextBased?.()) throw new Error('Announcement channel unavailable');
  const message = await channel.send({ embeds: [buildAnnouncement({ title, body, authorId })] });
  await audit
    .emit(client, {
      guildId: guild.id,
      kind: 'announcement',
      actorId: authorId,
      channelId: channel.id,
      embed: embeds.log({ title: 'Announcement published', description: title || '(untitled)' }),
    })
    .catch(() => {});
  return message;
}

function scheduleAnnouncement({ guildId, channelId, title, body, authorId, runAt }) {
  scheduler.schedule('announcement.publish', runAt, { guildId, channelId, title, body, authorId }, { guildId });
}

mod.job('announcement.publish', async (payload, { client }) => {
  const guild = await client.guilds.fetch(payload.guildId).catch(() => null);
  if (!guild) return;
  await publish({
    client,
    guild,
    channelId: payload.channelId,
    title: payload.title,
    body: payload.body,
    authorId: payload.authorId,
  });
});

module.exports = { publish, scheduleAnnouncement, buildAnnouncement };

module.exports.manifest = mod.manifest;
