'use strict';

/**
 * /backup — server structure snapshots and an additive restore.
 *
 * A restore is previewed first. Its Apply button carries only an opaque
 * confirmation session bound to the person, the server and the backup, so it
 * cannot be used by someone else, for another backup, or twice. Applying
 * needs the Owner tier, the same as /backup restore; the backup ID comes from
 * the session, never from the button.
 */
const { SlashCommandBuilder } = require('discord.js');
const { defineModule } = require('../core/manifest');
const backups = require('../systems/backups');
const ui = require('../services/components');
const interactions = require('../core/interactions');
const sessions = require('../core/sessions');
const { guard } = require('./shared');
const { UserError } = require('../core/errors');

const mod = defineModule('backupCommand');
const RESTORE_ACTION = 'backup.restore';
const RESTORE_TTL = 10 * 60_000;

/** sid: the confirmation session for a restore preview; null for a plain preview. */
function previewMessage(guild, result, sid = null) {
  const { backup, plan } = result;
  const sections = [
    { title: 'Snapshot', body: `**${backup.name}** · #${backup.id}\nCreated <t:${Math.floor(backup.created_at / 1000)}:F> by <@${backup.created_by}>\nSaved from **${backup.snapshot.guildName}**.` },
    { title: 'Items to add', body: `**${plan.rolesToCreate.length}** missing roles\n**${plan.channelsToCreate.length}** missing channels\n**${plan.settingsToRestore.length}** missing EREBUS settings\n**${plan.unsupportedChannels.length}** unsupported channel types` },
    { title: 'Already present', body: `**${plan.existingRoleCount}** roles and **${plan.existingChannelCount}** channels matched and will be left untouched.` },
    { title: 'Safety boundary', body: 'Restore is additive only. It never deletes, renames, moves, or edits an existing role/channel, never overwrites a current setting, and strips Administrator and other high-impact permissions from recreated roles and channel grants. New items are placed at Discord’s default position.' },
  ];
  if (plan.unsupportedChannels.length) {
    sections.push({ title: 'Not restorable', body: plan.unsupportedChannels.slice(0, 8).map((item) => `${item.name} · type ${item.type}`).join('\n') });
  }
  const controls = sid
    ? [ui.actionRow(ui.button(interactions.cid('backup', 'apply', sid), 'Apply safe restore', 3), ui.button(interactions.cid('backup', 'cancel', sid), 'Cancel', 2))]
    : [];
  return ui.message([
    ui.card({
      eyebrow: 'Recovery',
      title: sid ? 'Restore preview' : 'Backup preview',
      description: sid
        ? `Review the additive changes below, then apply backup **#${backup.id}**. Nothing has changed yet. This preview expires in 10 minutes.`
        : `What restoring backup **#${backup.id}** would add. Nothing has changed.`,
      sections,
      controls,
      accent: sid ? ui.COLORS.amber : ui.COLORS.bone,
      footer: `${guild.name} · additive restore`,
    }),
  ], { ephemeral: true });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('backup')
    .setDescription('Create and safely restore server structure snapshots')
    .addSubcommand((sub) => sub.setName('create').setDescription('Capture roles, channels and EREBUS settings').addStringOption((option) => option.setName('name').setDescription('A name for this snapshot').setMaxLength(80).setRequired(true)))
    .addSubcommand((sub) => sub.setName('list').setDescription('List recent server snapshots'))
    .addSubcommand((sub) => sub.setName('preview').setDescription('Preview a snapshot without changing the server').addIntegerOption((option) => option.setName('id').setDescription('Backup ID').setMinValue(1).setRequired(true)))
    .addSubcommand((sub) => sub.setName('restore').setDescription('Review and apply a safe additive restore').addIntegerOption((option) => option.setName('id').setDescription('Backup ID').setMinValue(1).setRequired(true)))
    .addSubcommand((sub) => sub.setName('history').setDescription('Review previous restore attempts')),

  async execute({ interaction }) {
    guard(interaction, 'admin');
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();

    if (sub === 'create') {
      const name = interaction.options.getString('name', true).trim();
      if (!name) throw new UserError('Give this backup a name.');
      const backup = backups.create(guild, interaction.user.id, name);
      const body = `Backup **#${backup.id} · ${backup.name}** is saved. It contains **${backup.role_count}** roles, **${backup.channel_count}** channels and the current safe EREBUS settings snapshot.`;
      return interaction.reply(ui.message([
        ui.card({ eyebrow: 'Snapshot', title: 'Backup created', description: body, sections: [{ title: 'Integrity', body: 'A SHA-256 checksum is stored and verified before any preview or restore. Existing data was not modified.' }], footer: `${guild.name} · server snapshot` }),
      ], { ephemeral: true }));
    }

    if (sub === 'list') {
      const rows = backups.list(guild.id, 20);
      return interaction.reply(ui.message([
        ui.card({
          eyebrow: 'Recovery',
          title: 'Server backups',
          description: rows.length ? 'Recent server snapshots. Use `/backup preview id:<id>` before restoring anything.' : 'No server snapshots have been created yet.',
          sections: rows.slice(0, 12).map((item) => ({ title: `#${item.id} · ${item.name}`, body: `${item.role_count} roles · ${item.channel_count} channels · <t:${Math.floor(item.created_at / 1000)}:R> · <@${item.created_by}>` })),
          footer: `Showing ${rows.length} of up to 20 recent snapshots`,
        }),
      ], { ephemeral: true }));
    }

    if (sub === 'history') {
      const rows = backups.history(guild.id, 12);
      return interaction.reply(ui.message([
        ui.card({
          eyebrow: 'Recovery',
          title: 'Restore history',
          description: rows.length ? 'Each restore is recorded with its created items, skipped items and errors.' : 'No restore attempts have been recorded.',
          sections: rows.slice(0, 10).map((row) => {
            let result = {};
            try { result = JSON.parse(row.result); } catch { result = {}; }
            const stats = result.summary || {};
            return { title: `Backup #${row.backup_id} · <t:${Math.floor(row.created_at / 1000)}:R>`, body: `By <@${row.actor_id}> · ${stats.rolesCreated || 0} roles added · ${stats.channelsCreated || 0} channels added · ${stats.settingsAdded || 0} settings added · ${stats.errors || 0} issue(s)` };
          }),
          footer: 'Restore history for this server',
        }),
      ], { ephemeral: true }));
    }

    const backupId = interaction.options.getInteger('id', true);
    const result = backups.preview(guild, backupId);
    if (!result) throw new UserError(`Backup #${backupId} was not found in this server.`);
    const sid = sub === 'restore'
      ? sessions.create({ guildId: guild.id, userId: interaction.user.id, action: RESTORE_ACTION, target: String(backupId), ttlMs: RESTORE_TTL })
      : null;
    return interaction.reply(previewMessage(guild, result, sid));
  },
};

mod.button('backup', 'apply', async ({ interaction, args }) => {
  // Consumed once, by the person who opened the preview, in this server.
  const session = sessions.consume(args[0], { userId: interaction.user.id, guildId: interaction.guildId, action: RESTORE_ACTION });
  const backupId = Number(session.target);
  if (!Number.isSafeInteger(backupId) || backupId < 1) throw new UserError('That restore preview is not valid. Run /backup restore again.');
  await interaction.deferUpdate();
  const result = await backups.restore(interaction.guild, backupId, interaction.user.id);
  if (!result) throw new UserError(`Backup #${backupId} was not found in this server.`);
  const { results, summary, backup } = result;
  const details = [
    `**${summary.rolesCreated}** roles created`,
    `**${summary.channelsCreated}** channels created`,
    `**${summary.settingsAdded}** missing settings restored`,
    `**${summary.unsupported}** unsupported channel types skipped`,
    `**${summary.errors}** issue(s)`,
  ].join('\n');
  const extra = [];
  if (results.errors.length) extra.push({ title: 'Issues', body: results.errors.slice(0, 8).map((line) => `• ${line}`).join('\n') });
  if (results.unsupported.length) extra.push({ title: 'Skipped channel types', body: results.unsupported.slice(0, 8).join(', ') });
  await interaction.editReply(ui.update([
    ui.card({
      eyebrow: 'Recovery',
      title: summary.errors ? 'Restore completed with issues' : 'Safe restore completed',
      description: `Backup **#${backup.id} · ${backup.name}** has been processed. Existing server items and live settings were left untouched.`,
      sections: [{ title: 'Restore result', body: details }, ...extra],
      accent: summary.errors ? ui.COLORS.amber : ui.COLORS.green,
      footer: 'Recorded in the audit log',
    }),
  ]));
}, { policy: 'owner' });

mod.button('backup', 'cancel', async ({ interaction, args }) => {
  sessions.cancel(args[0], interaction.user.id);
  await interaction.deferUpdate();
  await interaction.editReply(ui.update([
    ui.card({ eyebrow: 'Recovery', title: 'Restore cancelled', description: 'Nothing was changed. Run `/backup restore` to start again.' }),
  ]));
}, { policy: 'owner' });

module.exports.manifest = mod.manifest;
