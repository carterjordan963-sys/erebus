'use strict';

const { SlashCommandBuilder, ChannelType } = require('discord.js');
const moderation = require('../systems/moderation');
const embeds = require('../services/embeds');
const text = require('../ui/text');
const { parseDuration, formatDuration } = require('../utils/format');
const { member } = require('./shared');
const { UserError } = require('../core/errors');

const PAGE = 8;
const reasonOption = (option, required = false) => option.setName('reason').setDescription('Why (shown in the case and the log)').setMaxLength(300).setRequired(required);
const memberOption = (option) => option.setName('member').setDescription('Who').setRequired(true);

function caseLine(row) {
  const flags = row.status && row.status !== 'applied' ? ` · **${row.status}**` : '';
  return `**#${row.case_no}** ${row.kind}${flags} · ${text.relative(row.created_at)} by <@${row.moderator_id}>${row.reason ? `\n> ${text.truncate(row.reason, 160)}` : ''}`;
}

const EVENT_TEXT = {
  created: 'created',
  applied: 'applied in Discord',
  failed: 'failed',
  'reason-edited': 'reason changed',
  voided: 'voided',
  expired: 'expired',
  nickname: 'nickname changed',
};

module.exports = {
  data: new SlashCommandBuilder()
    .setName('moderation')
    .setDescription('Moderation tools; every action is a numbered case')
    .addSubcommand((sub) => sub.setName('warn').setDescription('Add a warning to a member’s record')
      .addUserOption(memberOption).addStringOption((o) => reasonOption(o, true)))
    .addSubcommand((sub) => sub.setName('unwarn').setDescription('Remove a warning (the latest, or a given case)')
      .addUserOption(memberOption).addStringOption((o) => reasonOption(o, true))
      .addIntegerOption((o) => o.setName('case').setDescription('Warning case number (default: their latest)').setMinValue(1)))
    .addSubcommand((sub) => sub.setName('timeout').setDescription('Time a member out')
      .addUserOption(memberOption)
      .addStringOption((o) => o.setName('duration').setDescription('e.g. 10m, 2h, 3d (max 28d)').setRequired(true).setMaxLength(10))
      .addStringOption((o) => reasonOption(o)))
    .addSubcommand((sub) => sub.setName('untimeout').setDescription('Remove a timeout')
      .addUserOption(memberOption).addStringOption((o) => reasonOption(o)))
    .addSubcommand((sub) => sub.setName('kick').setDescription('Remove a member from the server')
      .addUserOption(memberOption).addStringOption((o) => reasonOption(o)))
    .addSubcommand((sub) => sub.setName('ban').setDescription('Ban a member, permanently or for a while')
      .addUserOption(memberOption).addStringOption((o) => reasonOption(o))
      .addStringOption((o) => o.setName('duration').setDescription('Temporary ban, e.g. 7d (empty = permanent)').setMaxLength(10))
      .addIntegerOption((o) => o.setName('delete_days').setDescription('Delete their messages from the last N days (0–7)').setMinValue(0).setMaxValue(7)))
    .addSubcommand((sub) => sub.setName('softban').setDescription('Ban and immediately unban to clear recent messages')
      .addUserOption(memberOption).addStringOption((o) => reasonOption(o))
      .addIntegerOption((o) => o.setName('delete_days').setDescription('Days of messages to delete (1–7, default 1)').setMinValue(1).setMaxValue(7)))
    .addSubcommand((sub) => sub.setName('unban').setDescription('Lift a ban')
      .addStringOption((o) => o.setName('user_id').setDescription('The banned user’s ID').setRequired(true).setMaxLength(25))
      .addStringOption((o) => reasonOption(o)))
    .addSubcommand((sub) => sub.setName('nick').setDescription('Change or clear a member’s nickname')
      .addUserOption(memberOption)
      .addStringOption((o) => o.setName('nickname').setDescription('New nickname (empty clears it)').setMaxLength(32))
      .addStringOption((o) => reasonOption(o)))
    .addSubcommand((sub) => sub.setName('clear').setDescription('Delete recent messages in this channel')
      .addIntegerOption((o) => o.setName('count').setDescription('How many (1–100)').setRequired(true).setMinValue(1).setMaxValue(100))
      .addUserOption((o) => o.setName('member').setDescription('Only messages from this member')))
    .addSubcommand((sub) => sub.setName('slowmode').setDescription('Set slowmode in a channel')
      .addIntegerOption((o) => o.setName('seconds').setDescription('0 turns it off; max 21600').setRequired(true).setMinValue(0).setMaxValue(21600))
      .addChannelOption((o) => o.setName('channel').setDescription('Default: this channel').addChannelTypes(ChannelType.GuildText, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.GuildVoice))
      .addStringOption((o) => reasonOption(o)))
    .addSubcommand((sub) => sub.setName('lock').setDescription('Stop @everyone sending messages in a channel')
      .addChannelOption((o) => o.setName('channel').setDescription('Default: this channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addStringOption((o) => reasonOption(o)))
    .addSubcommand((sub) => sub.setName('unlock').setDescription('Undo a channel lock exactly')
      .addChannelOption((o) => o.setName('channel').setDescription('Default: this channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addStringOption((o) => reasonOption(o)))
    .addSubcommand((sub) => sub.setName('history').setDescription('A member’s cases, newest first')
      .addUserOption(memberOption)
      .addIntegerOption((o) => o.setName('page').setDescription('Page number').setMinValue(1)))
    .addSubcommand((sub) => sub.setName('profile').setDescription('A member’s moderation summary')
      .addUserOption(memberOption))
    .addSubcommand((sub) => sub.setName('case').setDescription('Look up one case and its change history')
      .addIntegerOption((o) => o.setName('number').setDescription('Case number').setRequired(true).setMinValue(1)))
    .addSubcommand((sub) => sub.setName('reason').setDescription('Correct the reason on a case (the old one is kept)')
      .addIntegerOption((o) => o.setName('number').setDescription('Case number').setRequired(true).setMinValue(1))
      .addStringOption((o) => o.setName('reason').setDescription('New reason').setRequired(true).setMaxLength(300)))
    .addSubcommand((sub) => sub.setName('void').setDescription('Mark a case as a mistake (the record is kept)')
      .addIntegerOption((o) => o.setName('number').setDescription('Case number').setRequired(true).setMinValue(1))
      .addStringOption((o) => o.setName('reason').setDescription('Why it was a mistake').setRequired(true).setMaxLength(300))),

  async execute({ interaction, client }) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const reason = interaction.options.getString('reason') || '';
    const reply = (embed) => (interaction.deferred ? interaction.editReply({ embeds: [embed] }) : interaction.reply({ embeds: [embed], ephemeral: true }));

    if (sub === 'history') {
      const user = interaction.options.getUser('member', true);
      const total = moderation.historyCount(guild.id, user.id);
      const pages = Math.max(1, Math.ceil(total / PAGE));
      const page = Math.min(interaction.options.getInteger('page') || 1, pages);
      const rows = moderation.history(guild.id, user.id, PAGE, (page - 1) * PAGE);
      return reply(embeds.info({
        section: 'Moderation',
        title: `Cases for ${text.escape(user.username)}`,
        description: rows.length ? rows.map(caseLine).join('\n') : 'No cases on record.',
        footerNote: `Page ${page} of ${pages} · ${text.plural(total, 'case')}`,
      }));
    }

    if (sub === 'profile') {
      const user = interaction.options.getUser('member', true);
      const data = moderation.profile(guild.id, user.id);
      const target = await guild.members.fetch(user.id).catch(() => null);
      const banned = target ? null : await guild.bans.fetch(user.id).catch(() => null);
      const state = target
        ? (target.communicationDisabledUntilTimestamp > Date.now() ? `In the server · timed out until ${text.timestamp(target.communicationDisabledUntilTimestamp)}` : 'In the server')
        : banned ? 'Banned' : 'Not in the server';
      return reply(embeds.info({
        section: 'Moderation',
        title: `Profile: ${text.escape(user.username)}`,
        fields: [
          { name: 'Status', value: state, inline: true },
          { name: 'Active warnings', value: String(data.activeWarnings), inline: true },
          { name: 'Staff notes', value: String(data.notes), inline: true },
          { name: 'Applied cases', value: data.byKind.length ? data.byKind.map((row) => `${row.kind} ${row.n}`).join(' · ') : 'none' },
          { name: 'Recent', value: data.recent.length ? data.recent.map(caseLine).join('\n') : 'No cases.' },
        ],
        footerNote: `${text.plural(data.total, 'case')} in total · ${data.voided} voided`,
      }));
    }

    if (sub === 'case') {
      const number = interaction.options.getInteger('number', true);
      const row = moderation.getCase(guild.id, number);
      if (!row) throw new UserError(`Case #${number} does not exist.`);
      const events = moderation.caseHistory(guild.id, number);
      return reply(embeds.info({
        section: 'Moderation',
        title: `Case #${row.case_no}: ${row.kind}`,
        fields: [
          { name: 'Member', value: `<@${row.user_id}>`, inline: true },
          { name: 'Moderator', value: `<@${row.moderator_id}>`, inline: true },
          { name: 'Status', value: `${row.status || 'applied'}${row.active ? ' · in effect' : ''}`, inline: true },
          { name: 'Created', value: text.timestamp(row.created_at), inline: true },
          row.expires_at ? { name: 'Expires', value: text.relative(row.expires_at), inline: true } : null,
          row.related_case ? { name: 'Related case', value: `#${row.related_case}`, inline: true } : null,
          { name: 'Reason', value: row.reason || 'No reason given' },
          row.error ? { name: 'Why it failed', value: row.error } : null,
          row.resolution ? { name: 'Resolution', value: row.resolution } : null,
          { name: 'History', value: events.length ? events.slice(-8).map((event) => `${text.relative(event.created_at)} · ${EVENT_TEXT[event.event_type] || event.event_type}${event.actor_id ? ` by <@${event.actor_id}>` : ''}${event.note ? ` · ${text.truncate(event.note, 80)}` : ''}`).join('\n') : 'No changes recorded.' },
        ].filter(Boolean),
      }));
    }

    if (sub === 'reason') {
      const number = interaction.options.getInteger('number', true);
      moderation.setReason(guild.id, number, interaction.options.getString('reason', true), interaction.user.id);
      return reply(embeds.success(`Case #${number} now has the new reason. The previous reason is kept in its history.`));
    }

    if (sub === 'void') {
      const number = interaction.options.getInteger('number', true);
      const result = moderation.voidCase(guild.id, number, { actorId: interaction.user.id, reason: interaction.options.getString('reason', true), member: interaction.member, guild });
      const follow = result.stillInEffect
        ? ` The ${result.kind} itself is still in effect in Discord: use \`/moderation ${result.kind === 'timeout' ? 'untimeout' : 'unban'}\` to lift it.`
        : '';
      return reply(embeds.success(`Case #${number} is voided and no longer counts.${follow}`));
    }

    if (sub === 'unban') {
      const userId = interaction.options.getString('user_id', true).trim();
      if (!/^\d{15,25}$/.test(userId)) throw new UserError('That is not a valid user ID.');
      await interaction.deferReply({ ephemeral: true });
      const caseNo = await moderation.unban({ client, guild, userId, reason, moderatorId: interaction.user.id });
      return reply(embeds.success(`<@${userId}> was unbanned. Case #${caseNo}.`));
    }

    if (sub === 'clear') {
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser('member');
      const deleted = await moderation.clear({ interaction, count: interaction.options.getInteger('count', true), target });
      return reply(embeds.success(`Deleted ${text.plural(deleted, 'message')}${target ? ` from <@${target.id}>` : ''}.`));
    }

    if (sub === 'slowmode') {
      const channel = interaction.options.getChannel('channel') || interaction.channel;
      const { before, after } = await moderation.slowmode({ interaction, channel, seconds: interaction.options.getInteger('seconds', true), reason });
      return reply(embeds.success(after ? `Slowmode in <#${channel.id}> is now ${text.duration(after * 1000)} (was ${before ? text.duration(before * 1000) : 'off'}).` : `Slowmode in <#${channel.id}> is off.`));
    }

    if (sub === 'lock' || sub === 'unlock') {
      const channel = interaction.options.getChannel('channel') || interaction.channel;
      if (sub === 'lock') {
        await moderation.lockChannel({ interaction, channel, reason });
        return reply(embeds.success(`<#${channel.id}> is locked: @everyone cannot send messages. \`/moderation unlock\` restores the previous setting exactly.`));
      }
      await moderation.unlockChannel({ interaction, channel, reason });
      return reply(embeds.success(`<#${channel.id}> is unlocked and back to its previous setting.`));
    }

    const target = await member(interaction);
    await interaction.deferReply({ ephemeral: true });

    if (sub === 'warn') {
      const { caseNo, escalated } = await moderation.warn({ client, guild, interaction, target, reason });
      return reply(embeds.success(`${text.escape(target.user.tag)} was warned. Case #${caseNo}.${escalated ? ` That reached an escalation step: case #${escalated}.` : ''}`));
    }
    if (sub === 'unwarn') {
      const result = moderation.unwarn({ guild, interaction, target, caseNo: interaction.options.getInteger('case'), reason });
      return reply(embeds.success(`Warning case #${result.case_no} was removed from ${text.escape(target.user.tag)}’s record.`));
    }
    if (sub === 'timeout') {
      const durationMs = parseDuration(interaction.options.getString('duration', true));
      const caseNo = await moderation.timeout({ client, guild, interaction, target, reason, durationMs });
      return reply(embeds.success(`${text.escape(target.user.tag)} is timed out for ${formatDuration(durationMs)}. Case #${caseNo}.`));
    }
    if (sub === 'untimeout') {
      const caseNo = await moderation.untimeout({ client, guild, interaction, target, reason });
      return reply(embeds.success(`${text.escape(target.user.tag)} can talk again. Case #${caseNo}.`));
    }
    if (sub === 'kick') {
      const caseNo = await moderation.kick({ client, guild, interaction, target, reason });
      return reply(embeds.success(`${text.escape(target.user.tag)} was kicked. Case #${caseNo}.`));
    }
    if (sub === 'ban') {
      const duration = interaction.options.getString('duration');
      const durationMs = duration ? parseDuration(duration) : null;
      if (duration && !durationMs) throw new UserError('Use a duration like `7d` or `12h`, or leave it empty for a permanent ban.');
      const caseNo = await moderation.ban({ client, guild, interaction, target, reason, durationMs, deleteDays: interaction.options.getInteger('delete_days') || 0 });
      return reply(embeds.success(`${text.escape(target.user.tag)} was banned${durationMs ? ` for ${formatDuration(durationMs)}` : ''}. Case #${caseNo}.`));
    }
    if (sub === 'softban') {
      const caseNo = await moderation.softban({ client, guild, interaction, target, reason, deleteDays: interaction.options.getInteger('delete_days') || 1 });
      return reply(embeds.success(`${text.escape(target.user.tag)} was softbanned: recent messages removed, and they can rejoin. Case #${caseNo}.`));
    }
    if (sub === 'nick') {
      const caseNo = await moderation.nickname({ client, guild, interaction, target, nick: interaction.options.getString('nickname') || '', reason });
      return reply(embeds.success(`Nickname updated for ${text.escape(target.user.tag)}. Case #${caseNo}.`));
    }
    throw new UserError('Unknown moderation action.');
  },
};
