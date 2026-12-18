'use strict';

const { SlashCommandBuilder } = require('discord.js');
const automod = require('../systems/automod');
const moderation = require('../systems/moderation');
const embeds = require('../services/embeds');
const { UserError } = require('../services/permissions');
const { parseDuration, formatDuration, truncate } = require('../utils/format');
const { respond } = require('../core/interactions');
const { guard } = require('./shared');

const RULE_CHOICES = Object.entries(automod.RULES).map(([value, rule]) => ({ name: rule.label.slice(0, 100), value }));

function describeRule(key, rule) {
  const bits = [rule.on ? '**on**' : 'off', `action: ${rule.action}`];
  if (rule.limit !== undefined) bits.push(`limit: ${rule.limit}`);
  if (rule.window !== undefined) bits.push(`window: ${rule.window}s`);
  if (rule.action === 'timeout' && rule.timeout_ms) bits.push(`timeout: ${formatDuration(rule.timeout_ms)}`);
  return `${rule.on ? '🟢' : '⚫'} **${automod.RULES[key].label}** — ${bits.join(' · ')}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('automod')
    .setDescription('Automatic message moderation')
    .addSubcommand((sub) => sub.setName('status').setDescription('Show every rule and its current settings'))
    .addSubcommand((sub) =>
      sub
        .setName('enable')
        .setDescription('Turn the AutoMod engine on or off for this server')
        .addBooleanOption((option) => option.setName('enabled').setDescription('On or off').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('rule')
        .setDescription('Configure one rule')
        .addStringOption((option) => option.setName('rule').setDescription('Which rule').setRequired(true).addChoices(...RULE_CHOICES))
        .addBooleanOption((option) => option.setName('on').setDescription('Enable the rule'))
        .addStringOption((option) =>
          option
            .setName('action')
            .setDescription('What happens on a hit')
            .addChoices(
              { name: 'Log only', value: 'log' },
              { name: 'Delete the message', value: 'delete' },
              { name: 'Delete and warn (counts toward escalation)', value: 'warn' },
              { name: 'Delete and time out', value: 'timeout' },
            ),
        )
        .addIntegerOption((option) => option.setName('limit').setDescription('Threshold (mentions, percent, messages…)').setMinValue(1).setMaxValue(100))
        .addIntegerOption((option) => option.setName('window').setDescription('Window in seconds (spam and repeats)').setMinValue(2).setMaxValue(120))
        .addStringOption((option) => option.setName('timeout').setDescription('Timeout length, e.g. 10m or 1h')),
    )
    .addSubcommand((sub) =>
      sub
        .setName('words')
        .setDescription('Manage prohibited words')
        .addStringOption((option) => option.setName('operation').setDescription('What to do').setRequired(true).addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }, { name: 'List', value: 'list' }))
        .addStringOption((option) => option.setName('word').setDescription('Word or phrase').setMaxLength(60)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('domains')
        .setDescription('Manage allowed and blocked link domains')
        .addStringOption((option) => option.setName('list').setDescription('Which list').setRequired(true).addChoices({ name: 'Allowed (exempt from the link rule)', value: 'allowed' }, { name: 'Blocked (always a phishing hit)', value: 'blocked' }))
        .addStringOption((option) => option.setName('operation').setDescription('What to do').setRequired(true).addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }, { name: 'List', value: 'list' }))
        .addStringOption((option) => option.setName('domain').setDescription('e.g. youtube.com').setMaxLength(100)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('exempt')
        .setDescription('Exempt a role, channel or member from AutoMod')
        .addStringOption((option) => option.setName('operation').setDescription('What to do').setRequired(true).addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }))
        .addRoleOption((option) => option.setName('role').setDescription('Role'))
        .addChannelOption((option) => option.setName('channel').setDescription('Channel'))
        .addUserOption((option) => option.setName('member').setDescription('Member')),
    )
    .addSubcommand((sub) =>
      sub
        .setName('accountage')
        .setDescription('Minimum account age (days) before a member may post links')
        .addIntegerOption((option) => option.setName('days').setDescription('0 disables').setRequired(true).setMinValue(0).setMaxValue(365)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('escalation')
        .setDescription('Punishment steps for repeated warnings')
        .addStringOption((option) => option.setName('operation').setDescription('What to do').setRequired(true).addChoices({ name: 'Set a step', value: 'set' }, { name: 'Remove a step', value: 'remove' }, { name: 'List steps', value: 'list' }))
        .addIntegerOption((option) => option.setName('warns').setDescription('Active warning count that triggers the step').setMinValue(1).setMaxValue(50))
        .addStringOption((option) => option.setName('action').setDescription('Step action').addChoices({ name: 'Timeout', value: 'timeout' }, { name: 'Kick', value: 'kick' }, { name: 'Ban', value: 'ban' }))
        .addStringOption((option) => option.setName('duration').setDescription('Timeout length, e.g. 1h or 2d')),
    )
    .addSubcommand((sub) => sub.setName('incidents').setDescription('Recent AutoMod actions and 7-day totals')),
  async execute({ interaction }) {
    const sub = interaction.options.getSubcommand();
    guard(interaction, sub === 'incidents' || sub === 'status' ? 'staff' : 'admin');
    const guildId = interaction.guild.id;

    if (sub === 'status') {
      const cfg = automod.config(guildId);
      const steps = moderation.escalationRules(guildId);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'AUTOMOD',
            title: cfg.enabled ? 'AUTOMOD • ACTIVE' : 'AUTOMOD • OFF',
            description: Object.entries(cfg.rules).map(([key, rule]) => describeRule(key, rule)).join('\n'),
            fields: [
              { name: 'Prohibited words', value: String(cfg.words.length), inline: true },
              { name: 'Allowed / blocked domains', value: `${cfg.allowedDomains.length} / ${cfg.blockedDomains.length}`, inline: true },
              { name: 'Exemptions', value: `${cfg.exemptRoles.length} roles · ${cfg.exemptChannels.length} channels · ${cfg.exemptUsers.length} members`, inline: true },
              { name: 'Warning escalation', value: steps.length ? steps.map((s) => `${s.warns} → ${s.action}${s.duration_ms ? ` ${formatDuration(s.duration_ms)}` : ''}`).join(' · ') : 'No steps set — warnings are only recorded.' },
            ],
            footerNote: 'Staff and administrators are never filtered',
          }),
        ],
      });
    }

    if (sub === 'enable') {
      const enabled = interaction.options.getBoolean('enabled', true);
      automod.setEnabled(guildId, enabled);
      return respond(interaction, { embeds: [embeds.success(`AutoMod is now **${enabled ? 'on' : 'off'}**. Your rule settings were kept.`)] });
    }

    if (sub === 'rule') {
      const key = interaction.options.getString('rule', true);
      const timeoutText = interaction.options.getString('timeout');
      const timeoutMs = timeoutText ? parseDuration(timeoutText) : null;
      if (timeoutText && (!timeoutMs || timeoutMs > 28 * 86_400_000)) throw new UserError('Use a timeout like `10m`, `1h` or `2d` (max 28 days).');
      const rule = automod.setRule(guildId, key, {
        on: interaction.options.getBoolean('on') ?? undefined,
        action: interaction.options.getString('action') ?? undefined,
        limit: interaction.options.getInteger('limit') ?? undefined,
        window: interaction.options.getInteger('window') ?? undefined,
        timeout_ms: timeoutMs ?? undefined,
      });
      return respond(interaction, { embeds: [embeds.success(describeRule(key, rule), 'Rule saved')] });
    }

    if (sub === 'words' || sub === 'domains') {
      const op = interaction.options.getString('operation', true);
      const list = sub === 'words' ? 'words' : interaction.options.getString('list', true);
      const value = interaction.options.getString(sub === 'words' ? 'word' : 'domain');
      if (op !== 'list' && !value) throw new UserError('Give me the entry to add or remove.');
      const items = op === 'list' ? automod.config(guildId)[list === 'words' ? 'words' : list === 'allowed' ? 'allowedDomains' : 'blockedDomains'] : automod.listEdit(guildId, list, op, value);
      const shown = items.length ? truncate(items.map((item) => `\`${item}\``).join(', '), 3800) : 'Nothing listed.';
      return respond(interaction, { embeds: [embeds.info({ section: 'AUTOMOD', title: `${list.toUpperCase()} • ${items.length}`, description: shown })] });
    }

    if (sub === 'exempt') {
      const op = interaction.options.getString('operation', true);
      const role = interaction.options.getRole('role');
      const channel = interaction.options.getChannel('channel');
      const user = interaction.options.getUser('member');
      if (!role && !channel && !user) throw new UserError('Pick a role, a channel or a member.');
      if (role) automod.listEdit(guildId, 'roles', op, role.id);
      if (channel) automod.listEdit(guildId, 'channels', op, channel.id);
      if (user) automod.listEdit(guildId, 'users', op, user.id);
      return respond(interaction, { embeds: [embeds.success(`Exemptions ${op === 'add' ? 'added' : 'removed'}.`)] });
    }

    if (sub === 'accountage') {
      const days = interaction.options.getInteger('days', true);
      const { db } = require('../db/connection');
      automod.config(guildId);
      db().prepare('UPDATE automod_config SET min_account_days = ?, updated_at = ? WHERE guild_id = ?').run(days, Date.now(), guildId);
      return respond(interaction, {
        embeds: [embeds.success(days ? `Accounts younger than ${days} day(s) are checked by the **new-account links** rule once it is switched on.` : 'Account-age gate disabled.')],
      });
    }

    if (sub === 'escalation') {
      const op = interaction.options.getString('operation', true);
      if (op === 'set') {
        const warns = interaction.options.getInteger('warns');
        const action = interaction.options.getString('action');
        if (!warns || !action) throw new UserError('Give the warning count and the action.');
        const durationText = interaction.options.getString('duration');
        const durationMs = durationText ? parseDuration(durationText) : null;
        if (action === 'timeout' && !durationMs) throw new UserError('A timeout step needs a duration like `1h`.');
        moderation.setEscalation(guildId, warns, action, durationMs);
      } else if (op === 'remove') {
        const warns = interaction.options.getInteger('warns');
        if (!warns) throw new UserError('Which warning count should I remove?');
        if (!moderation.removeEscalation(guildId, warns)) throw new UserError('There is no step at that count.');
      }
      const steps = moderation.escalationRules(guildId);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'MODERATION',
            title: 'WARNING ESCALATION',
            description: steps.length ? steps.map((s) => `**${s.warns} warnings** → ${s.action}${s.duration_ms ? ` for ${formatDuration(s.duration_ms)}` : ''}`).join('\n') : 'No steps set.',
            footerNote: 'Warnings older than the warn window no longer count',
          }),
        ],
      });
    }

    if (sub === 'incidents') {
      const list = automod.incidents(guildId, 10);
      const stats = automod.incidentStats(guildId);
      return respond(interaction, {
        embeds: [
          embeds.info({
            section: 'AUTOMOD',
            title: 'RECENT INCIDENTS',
            description: list.length
              ? list.map((row) => `<t:${Math.floor(row.created_at / 1000)}:R> <@${row.user_id}> — **${automod.RULES[row.rule]?.label ?? row.rule}** · ${row.action}${row.case_no ? ` · case #${row.case_no}` : ''}`).join('\n')
              : 'Nothing has been caught yet.',
            fields: stats.length ? [{ name: 'Last 7 days', value: stats.map((s) => `${automod.RULES[s.rule]?.label ?? s.rule}: **${s.n}**`).join('\n') }] : [],
          }),
        ],
      });
    }
  },
};
