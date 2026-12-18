'use strict';

const { ChannelType, SlashCommandBuilder, escapeMarkdown } = require('discord.js');
const vouches = require('../systems/vouches');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');
const { requireLevel, setSetting, setting, UserError, staffRoles } = require('../services/permissions');
const panels = require('../services/panels');
const rating = require('../services/ratings');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('vouch')
    .setDescription('Community vouches and verified review panels')
    .addSubcommand((sub) => sub.setName('check').setDescription('Show approved vouches for a member').addUserOption((option) => option.setName('member').setDescription('Who').setRequired(true)))
    .addSubcommand((sub) => sub.setName('panel').setDescription('Publish the public vouch panel in a channel').addChannelOption((option) => option.setName('channel').setDescription('Public vouches channel').addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand((sub) => sub.setName('review-channel').setDescription('Set a private staff review channel; omit to publish vouches immediately').addChannelOption((option) => option.setName('channel').setDescription('Private staff review channel; leave empty to disable approval').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((sub) => sub.setName('status').setDescription('Check vouch panel, channel permissions and staff review readiness')),

  async execute({ interaction, client }) {
    guard(interaction);
    const sub = interaction.options.getSubcommand();

    if (sub === 'panel') {
      requireLevel(interaction.member, 'staff', 'Only staff can publish the public vouch panel.', interaction.guild);
      const channel = interaction.options.getChannel('channel', true);
      if (channel.guildId !== interaction.guildId || !channel.isTextBased?.()) throw new UserError('Choose a text channel in this server.');
      panels.bind(interaction.guildId, 'vouches', channel.id);
      if (!setting(interaction.guildId, 'channels.vouchReview', null)) setSetting(interaction.guildId, 'vouch.approval', false);
      const state = panels.explain(await panels.syncOne(client, interaction.guildId, 'vouches', { force: true, repair: true, trigger: 'command', actorId: interaction.user.id }));
      return respond(interaction, { embeds: [embeds.success(`The public vouch panel is configured in <#${channel.id}>. Publish result: **${state}**.`, 'Vouch panel')], ephemeral: true });
    }

    if (sub === 'review-channel') {
      requireLevel(interaction.member, 'admin', undefined, interaction.guild);
      const channel = interaction.options.getChannel('channel');
      if (channel && (channel.guildId !== interaction.guildId || !channel.isTextBased?.())) throw new UserError('Choose a text channel in this server.');
      if (channel) {
        const everyoneCanView = channel.permissionsFor(interaction.guild.roles.everyone)?.has('ViewChannel');
        const configuredStaff = staffRoles(interaction.guildId, interaction.guild);
        const staffCanView = configuredStaff.some((roleId) => {
          const role = interaction.guild.roles.cache.get(roleId);
          return role && channel.permissionsFor(role)?.has('ViewChannel');
        });
        if (everyoneCanView !== false || !staffCanView) throw new UserError('The review channel must deny View Channel to @everyone and allow it to at least one configured staff or administrator role.');
        setSetting(interaction.guildId, 'channels.vouchReview', channel.id);
        setSetting(interaction.guildId, 'vouch.approval', true);
        return respond(interaction, { embeds: [embeds.success(`Vouch submissions now go to <#${channel.id}> for staff approval before being published in the public vouches channel.`, 'Review channel configured')], ephemeral: true });
      }
      setSetting(interaction.guildId, 'channels.vouchReview', null);
      setSetting(interaction.guildId, 'vouch.approval', false);
      return respond(interaction, { embeds: [embeds.success('Staff approval is disabled. New vouches will publish directly in the configured public vouches channel.', 'Direct publishing enabled')], ephemeral: true });
    }

    if (sub === 'status') {
      requireLevel(interaction.member, 'admin', undefined, interaction.guild);
      const publicId = setting(interaction.guildId, 'channels.vouches', null);
      const reviewId = setting(interaction.guildId, 'channels.vouchReview', null);
      const publicChannel = publicId ? await interaction.guild.channels.fetch(String(publicId)).catch(() => null) : null;
      const reviewChannel = reviewId ? await interaction.guild.channels.fetch(String(reviewId)).catch(() => null) : null;
      const bot = interaction.guild.members.me;
      const publicPermissions = publicChannel?.permissionsFor(bot);
      const publicReady = Boolean(publicChannel?.isTextBased?.() && publicPermissions?.has(['ViewChannel', 'SendMessages', 'EmbedLinks', 'AttachFiles']));
      const reviewReady = Boolean(reviewChannel?.isTextBased?.() && vouches.isPrivateReviewChannel(reviewChannel, interaction.guild));
      const trustedRoles = staffRoles(interaction.guildId, interaction.guild)
        .filter((id) => interaction.guild.roles.cache.has(String(id)))
        .map((id) => interaction.guild.roles.cache.get(String(id)).name);
      const panel = panels.row(interaction.guildId, 'vouches');
      const channelLine = publicChannel?.isTextBased?.() ? `<#${publicChannel.id}>` : 'Not configured or missing';
      const reviewLine = reviewReady ? `<#${reviewChannel.id}> · private and staff-accessible` : 'Not ready · direct publishing will be used';
      const panelLine = panel?.message_id ? `Tracked message in <#${panel.channel_id}>` : 'No tracked panel message';
      const roleLine = trustedRoles.length ? trustedRoles.slice(0, 8).join(', ') : 'None detected/configured';
      return respond(interaction, { embeds: [embeds.info({
        section: 'EREBUS / VOUCH DIAGNOSTICS',
        title: 'Vouch system status',
        description: `Public destination: ${channelLine}
Public send permissions: ${publicReady ? 'Ready' : 'Missing View Channel, Send Messages, Embed Links or Attach Files'}
Private review queue: ${reviewLine}
Trusted staff roles eligible for vouches/reviews: ${roleLine}
Panel message: ${panelLine}
Approval mode: ${setting(interaction.guildId, 'vouch.approval', false) ? 'Staff approval' : 'Direct publishing'}`,
        footerNote: 'READ ONLY · NO SETTINGS CHANGED',
      })], ephemeral: true });
    }

    const targetUser = interaction.options.getUser('member', true);
    const target = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    if (!target) throw new UserError('That member is not in this server.');
    const rows = vouches.forMember(interaction.guild.id, target.id);
    const average = rating.average(rows);
    const recent = rows.slice(0, 8).map((row) => {
      const stars = rating.validRating(row.rating) === null ? 'Rating not recorded' : `${rating.stars(row.rating)} ${row.rating}/5`;
      return `**${stars}  ${row.experience}**\n${row.body.slice(0, 180)}${row.body.length > 180 ? '…' : ''}\n-# from <@${row.author_id}>`;
    }).join('\n\n');
    return respond(interaction, {
      embeds: [embeds.info({
        section: 'COMMUNITY REPUTATION',
        title: `Vouch profile · ${escapeMarkdown(target.user.username)}`,
        description: rows.length ? recent : 'No approved reviews yet.',
        fields: [
          { name: 'APPROVED REVIEWS', value: String(rows.length), inline: true },
          { name: 'AVERAGE RATING', value: average.count ? `${average.value.toFixed(2)} / 5 (${average.count} rated)` : 'No star ratings recorded', inline: true },
        ],
        footerNote: 'EREBUS VERIFIED FEEDBACK',
      })],
    });
  },
};
