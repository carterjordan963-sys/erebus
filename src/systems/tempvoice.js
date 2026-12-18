'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('tempvoice');

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const interactions = require('../core/interactions');
const logger = require('../core/logger');
const { setting, staffRoles, levelOf, UserError } = require('../services/permissions');
const authz = require('../security/authz');

function config(guildId) {
  return (
    db().prepare('SELECT * FROM temp_voice_config WHERE guild_id = ?').get(guildId) || {
      guild_id: guildId,
      hub_channel_id: null,
      category_id: null,
      enabled: 1,
    }
  );
}

function save(guildId, patch) {
  const next = { ...config(guildId), ...patch };
  db()
    .prepare(
      `INSERT INTO temp_voice_config (guild_id, hub_channel_id, category_id, enabled, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (guild_id) DO UPDATE SET
         hub_channel_id = excluded.hub_channel_id,
         category_id = excluded.category_id,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
    )
    .run(guildId, next.hub_channel_id || null, next.category_id || null, next.enabled ? 1 : 0, Date.now());
  return next;
}

function row(guildId, channelId) {
  return db().prepare('SELECT * FROM temp_voice WHERE guild_id = ? AND channel_id = ?').get(guildId, channelId);
}

function controls(channelId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(interactions.cid('voice', 'lock', channelId)).setLabel('Lock').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(interactions.cid('voice', 'hide', channelId)).setLabel('Hide').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(interactions.cid('voice', 'limit', channelId)).setLabel('User limit').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(interactions.cid('voice', 'rename', channelId)).setLabel('Rename').setStyle(ButtonStyle.Secondary),
    ),
  ];
}

function panel(channel, ownerId) {
  return {
    embeds: [
      embeds.panel({
        section: 'VOICE',
        title: 'YOUR VOICE CHANNEL',
        description:
          'This channel belongs to you while you are in it. Use the controls below to change who can join and how it looks.\n\nWhen everybody leaves, EREBUS removes the channel so the list stays tidy.',
        fields: [{ name: 'Owner', value: `<@${ownerId}>` }],
      }),
    ],
    components: controls(channel.id),
  };
}

async function createChannel(state, cfg) {
  const guild = state.guild;
  const member = state.member;
  const parent = cfg.category_id && guild.channels.cache.has(String(cfg.category_id)) ? String(cfg.category_id) : state.channel?.parentId || null;

  const channel = await guild.channels
    .create({
      name: `voice-${member.user.username}`.slice(0, 90).toLowerCase().replace(/[^a-z0-9-]/g, '-'),
      type: ChannelType.GuildVoice,
      parent: parent || undefined,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
        {
          id: member.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.MoveMembers,
            PermissionFlagsBits.MuteMembers,
            PermissionFlagsBits.DeafenMembers,
            PermissionFlagsBits.PrioritySpeaker,
          ],
        },
        {
          id: guild.members.me.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.Connect,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.MoveMembers,
            PermissionFlagsBits.ManageRoles,
          ],
        },
      ],
      reason: `Temporary voice for ${member.user.tag}`,
    })
    .catch((error) => {
      logger.warn('Temporary voice creation failed', error);
      return null;
    });

  if (!channel) return null;
  db()
    .prepare('INSERT INTO temp_voice (guild_id, channel_id, owner_id, created_at) VALUES (?, ?, ?, ?)')
    .run(guild.id, channel.id, member.id, Date.now());

  await member.voice.setChannel(channel).catch(() => {});
  await channel.send(panel(channel, member.id)).catch(() => {});
  return channel;
}

async function cleanup(guild, channelId) {
  const entry = row(guild.id, channelId);
  if (!entry) return;
  const channel = guild.channels.cache.get(String(channelId));
  if (channel && channel.members.size > 0) return;
  if (channel) await channel.delete('Temporary voice is empty').catch(() => {});
  db().prepare('DELETE FROM temp_voice WHERE guild_id = ? AND channel_id = ?').run(guild.id, channelId);
}

async function onVoiceState(oldState, newState) {
  const guild = newState.guild || oldState.guild;
  if (!guild) return;
  if (!setting(guild.id, 'modules.tempvoice', true)) return;
  const cfg = config(guild.id);
  if (!cfg.enabled) return;

  if (cfg.hub_channel_id && newState.channelId === String(cfg.hub_channel_id) && oldState.channelId !== newState.channelId) {
    await createChannel(newState, cfg);
    return;
  }

  if (oldState.channelId && oldState.channelId !== newState.channelId) {
    await cleanup(guild, oldState.channelId);
  }
}

function assertOwner(interaction, entry) {
  if (!entry) throw new UserError('That voice channel is not managed by EREBUS.');
  if (entry.owner_id === interaction.user.id) return;
  if (authz.has(interaction.member, interaction.guild, 'moderator')) return;
  throw new UserError('Only the owner of this channel can change it.');
}

mod.button('voice', 'lock', async ({ interaction, args }) => {
  const entry = row(interaction.guild.id, args[0]);
  assertOwner(interaction, entry);
  const channel = await interaction.guild.channels.fetch(String(args[0])).catch(() => null);
  if (!channel) throw new UserError('That channel is gone.');
  const everyone = interaction.guild.roles.everyone;
  const locked = !channel.permissionsFor(everyone)?.has(PermissionFlagsBits.Connect);
  await channel.permissionOverwrites.edit(everyone, { Connect: locked ? true : false }, { reason: `Voice lock by ${interaction.user.tag}` });
  await interaction.reply({ embeds: [embeds.success(locked ? 'The channel is open again.' : 'The channel is now locked.')], ephemeral: true });
});

mod.button('voice', 'hide', async ({ interaction, args }) => {
  const entry = row(interaction.guild.id, args[0]);
  assertOwner(interaction, entry);
  const channel = await interaction.guild.channels.fetch(String(args[0])).catch(() => null);
  if (!channel) throw new UserError('That channel is gone.');
  const everyone = interaction.guild.roles.everyone;
  const hidden = !channel.permissionsFor(everyone)?.has(PermissionFlagsBits.ViewChannel);
  await channel.permissionOverwrites.edit(everyone, { ViewChannel: hidden ? true : false }, { reason: `Voice hide by ${interaction.user.tag}` });
  await interaction.reply({ embeds: [embeds.success(hidden ? 'The channel is visible again.' : 'The channel is now hidden.')], ephemeral: true });
});

mod.button('voice', 'rename', async ({ interaction, args }) => {
  const entry = row(interaction.guild.id, args[0]);
  assertOwner(interaction, entry);
  const modal = new ModalBuilder()
    .setCustomId(interactions.cid('voice', 'renameSubmit', args[0]))
    .setTitle('Rename your channel')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('name').setLabel('New name').setStyle(TextInputStyle.Short).setMaxLength(80).setRequired(true),
      ),
    );
  await interaction.showModal(modal);
});

mod.modal('voice', 'renameSubmit', async ({ interaction, args }) => {
  const entry = row(interaction.guild.id, args[0]);
  assertOwner(interaction, entry);
  const channel = await interaction.guild.channels.fetch(String(args[0])).catch(() => null);
  if (!channel) throw new UserError('That channel is gone.');
  const name = interaction.fields.getTextInputValue('name').trim().slice(0, 90);
  await channel.setName(name, `Renamed by ${interaction.user.tag}`);
  await interaction.reply({ embeds: [embeds.success(`Renamed to **${name}**.`)], ephemeral: true });
});

mod.button('voice', 'limit', async ({ interaction, args }) => {
  const entry = row(interaction.guild.id, args[0]);
  assertOwner(interaction, entry);
  const modal = new ModalBuilder()
    .setCustomId(interactions.cid('voice', 'limitSubmit', args[0]))
    .setTitle('User limit')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('limit')
          .setLabel('How many people (0 = no limit)')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(2)
          .setRequired(true),
      ),
    );
  await interaction.showModal(modal);
});

mod.modal('voice', 'limitSubmit', async ({ interaction, args }) => {
  const entry = row(interaction.guild.id, args[0]);
  assertOwner(interaction, entry);
  const channel = await interaction.guild.channels.fetch(String(args[0])).catch(() => null);
  if (!channel) throw new UserError('That channel is gone.');
  const limit = Math.max(0, Math.min(99, Number(interaction.fields.getTextInputValue('limit')) || 0));
  await channel.setUserLimit(limit, `Limit set by ${interaction.user.tag}`);
  await interaction.reply({ embeds: [embeds.success(limit ? `Limited to ${limit} people.` : 'The limit was removed.')], ephemeral: true });
});

module.exports = { config, save, row, onVoiceState, cleanup, controls, panel, createChannel };

mod.on(require('discord.js').Events.VoiceStateUpdate, (oldState, newState) => {
  if (!(newState.guild || oldState.guild)) return undefined;
  return onVoiceState(oldState, newState);
}, { priority: 50, label: 'tempvoice:rooms' });

module.exports.manifest = mod.manifest;
