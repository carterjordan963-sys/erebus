'use strict';

const { SlashCommandBuilder } = require('discord.js');
const leveling = require('../systems/leveling');
const embeds = require('../services/embeds');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('level')
    .setDescription('Levels, rank and XP configuration')
    .addSubcommand((sub) =>
      sub
        .setName('rank')
        .setDescription('Show a member’s level and XP')
        .addUserOption((option) => option.setName('member').setDescription('Whose progress to show')),
    )
    .addSubcommand((sub) => sub.setName('top').setDescription('Show the server leaderboard'))
    .addSubcommand((sub) =>
      sub
        .setName('config')
        .setDescription('Change how XP is earned')
        .addBooleanOption((option) => option.setName('enabled').setDescription('Turn leveling on or off'))
        .addIntegerOption((option) => option.setName('message_xp').setDescription('XP per message').setMinValue(1).setMaxValue(200))
        .addIntegerOption((option) => option.setName('cooldown').setDescription('Seconds between XP-earning messages').setMinValue(0).setMaxValue(3600))
        .addIntegerOption((option) => option.setName('voice_xp').setDescription('XP per voice minute').setMinValue(0).setMaxValue(100))
        .addChannelOption((option) => option.setName('announce_channel').setDescription('Where level-ups are announced').addChannelTypes(0))
        .addBooleanOption((option) => option.setName('announce').setDescription('Announce level-ups at all')),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reward')
        .setDescription('Give a role at a level, or clear one')
        .addIntegerOption((option) => option.setName('level').setDescription('Level').setRequired(true).setMinValue(1).setMaxValue(200))
        .addRoleOption((option) => option.setName('role').setDescription('Role to grant — omit to clear')),
    ),
  async execute({ interaction }) {
    guard(interaction, 'user');
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;

    if (sub === 'rank') {
      const user = interaction.options.getUser('member') || interaction.user;
      return respond(interaction, { embeds: [leveling.profileEmbed(guild, user.id)] });
    }

    if (sub === 'top') {
      return respond(interaction, { embeds: [leveling.boardEmbed(guild.id)] });
    }

    guard(interaction, 'admin');

    if (sub === 'reward') {
      const level = interaction.options.getInteger('level', true);
      const role = interaction.options.getRole('role');
      if (!role) {
        const removed = leveling.clearReward(guild.id, level);
        return respond(interaction, { embeds: [removed ? embeds.success(`Reward at level ${level} removed.`) : embeds.warning('There was no reward at that level.')] });
      }
      try {
        leveling.setReward(guild.id, level, role.id, role, guild);
      } catch (error) {
        return respond(interaction, { embeds: [embeds.error(error.message)] });
      }
      return respond(interaction, { embeds: [embeds.success(`**${role.name}** is granted at level ${level}.`)] });
    }

    const enabled = interaction.options.getBoolean('enabled');
    const messageXp = interaction.options.getInteger('message_xp');
    const cooldown = interaction.options.getInteger('cooldown');
    const voiceXp = interaction.options.getInteger('voice_xp');
    const announceChannel = interaction.options.getChannel('announce_channel');
    const announce = interaction.options.getBoolean('announce');

    const patch = {};
    if (enabled !== null) patch.enabled = enabled ? 1 : 0;
    if (messageXp !== null) patch.message_xp = messageXp;
    if (cooldown !== null) patch.message_cooldown = cooldown * 1000;
    if (voiceXp !== null) patch.voice_xp = voiceXp;
    if (announceChannel) patch.announce_channel = announceChannel.id;
    if (announce !== null) patch.announce = announce ? 1 : 0;

    if (!Object.keys(patch).length) {
      const cfg = leveling.config(guild.id);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'LEVELS',
            title: 'LEVEL SETTINGS',
            fields: [
              { name: 'Enabled', value: cfg.enabled ? 'Yes' : 'No', inline: true },
              { name: 'Message XP', value: String(cfg.message_xp), inline: true },
              { name: 'Cooldown', value: `${Math.round(cfg.message_cooldown / 1000)}s`, inline: true },
              { name: 'Voice XP', value: `${cfg.voice_xp} / minute`, inline: true },
              { name: 'Announcements', value: cfg.announce ? (cfg.announce_channel ? `<#${cfg.announce_channel}>` : 'Not configured — no public announcements are sent') : 'Off', inline: true },
            ],
          }),
        ],
      });
    }

    const next = leveling.save(guild.id, patch);
    return respond(interaction, {
      embeds: [embeds.success(`Level settings saved. Message XP **${next.message_xp}**, voice XP **${next.voice_xp}**.`)]
    });
  },
};
