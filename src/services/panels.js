'use strict';

/**
 * Managed panels: binding, reconciliation and status. The engine lives in
 * src/panels/ (definitions, privacy, reconciler); this module is the facade
 * feature code uses, plus the panels module manifest (setup routes, the
 * periodic reconcile job and the startup sync).
 */
const config = require('../config');
const logger = require('../core/logger');
const jobs = require('../core/jobs');
const { defineModule } = require('../core/manifest');
const reconciler = require('../panels/reconciler');
const privacy = require('../panels/privacy');
const definitions = require('../panels/definitions');
const embeds = require('./embeds');
const settings = require('../core/settings');

const mod = defineModule('panels', { description: 'Managed panels: binding, reconciliation and status' });
const { NAME_RULES } = definitions;

/** Suggest channels for unbound panels by name. Never creates or renames anything. */
function suggest(guild) {
  const used = new Set();
  const matches = {};
  const channels = [...guild.channels.cache.values()].filter((channel) => channel.isTextBased?.() && !channel.isThread?.());
  for (const key of reconciler.keys()) {
    if (settings.get(guild.id, `channels.${key}`, null)) continue;
    const rule = NAME_RULES[key];
    if (!rule) continue;
    const purpose = definitions[key].privacy;
    const best = channels.find((channel) => {
      if (used.has(channel.id) || !rule.test(channel.name.toLowerCase())) return false;
      if (purpose === 'staff' || purpose === 'archive') return privacy.validate(guild, channel, { purpose }).ok;
      return true;
    });
    if (best) {
      matches[key] = best.id;
      used.add(best.id);
    }
  }
  return matches;
}

function isPrivateStaffChannel(guild, channel) {
  return privacy.validate(guild, channel, { purpose: 'staff', requireFiles: false }).ok;
}

async function reconcileAll(client, options) {
  const summary = {};
  for (const guildId of client.guilds.cache.keys()) {
    const result = await reconciler.syncGuild(client, guildId, options);
    summary[guildId] = Object.entries(result).filter(([, status]) => !['UNCONFIGURED', 'RETIRED'].includes(status));
  }
  return summary;
}

mod.job('panels.reconcile', async (_payload, { client }) => {
  try {
    const summary = await reconcileAll(client, { repair: false, trigger: 'scheduled' });
    for (const [guildId, entries] of Object.entries(summary)) {
      const changed = entries.filter(([, status]) => status !== 'CURRENT');
      if (changed.length) logger.info(`Panels ${guildId}: ${changed.map(([key, status]) => `${key}=${status}`).join(' ')}`);
    }
  } finally {
    jobs.ensure('panels.reconcile', Date.now() + config.reconcileIntervalMinutes * 60_000);
  }
});

mod.onReady(async (client) => {
  const summary = await reconcileAll(client, { repair: true, trigger: 'startup' });
  for (const [guildId, entries] of Object.entries(summary)) {
    if (entries.length) logger.info(`Panels ${guildId}: ${entries.map(([key, status]) => `${key}=${status}`).join(' ')}`);
  }
  jobs.ensure('panels.reconcile', Date.now() + config.reconcileIntervalMinutes * 60_000);
}, { label: 'panels:startup-sync', order: 80 });

mod.button('panels', 'applySetup', async ({ interaction, client }) => {
  await interaction.deferUpdate();
  const matches = suggest(interaction.guild);
  const results = [];
  for (const [key, channelId] of Object.entries(matches)) {
    reconciler.bind(interaction.guild.id, key, channelId);
    const status = await reconciler.syncOne(client, interaction.guild.id, key, { force: true, repair: true, trigger: 'setup', actorId: interaction.user.id });
    results.push(`**${key}** → <#${channelId}> — ${reconciler.explain(status)}`);
  }
  await interaction.editReply({
    embeds: [embeds.success(results.length ? results.join('\n') : 'Every panel already has a channel — nothing changed.', results.length ? 'Panels published' : 'Nothing to do')],
    components: [],
  });
}, { policy: 'admin' });

mod.button('panels', 'cancelSetup', async ({ interaction }) => {
  await interaction.update({
    embeds: [embeds.info({ section: 'Panels', title: 'Nothing changed', description: 'No panel was bound. Run /panels setup again whenever you want.' })],
    components: [],
  });
}, { policy: 'admin' });

module.exports = {
  ...reconciler,
  definitions,
  suggest,
  NAME_RULES,
  isPrivateStaffChannel,
  reconcileAll,
  manifest: mod.manifest,
};
