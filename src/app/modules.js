'use strict';

/**
 * The module list. Order matters only for readability of diagnostics; event
 * subscribers are ordered by their declared priority, ready hooks by order.
 * Adding a module = add its file here. Nothing registers itself on require.
 */
const { isManifest } = require('../core/manifest');

const MODULES = [
  ['panels', '../services/panels'],
  ['logging', '../systems/logging'],
  ['security', '../systems/security'],
  ['automod', '../systems/automod'],
  ['moderation', '../systems/moderation'],
  ['memberRole', '../systems/memberRole'],
  ['welcome', '../systems/welcome'],
  ['verification', '../systems/verification'],
  ['tickets', '../systems/tickets'],
  ['support', '../systems/support'],
  ['applications', '../systems/applications'],
  ['storefront', '../systems/storefront'],
  ['platformIntegration', '../systems/platformIntegration'],
  ['vouches', '../systems/vouches'],
  ['suggestions', '../systems/suggestions'],
  ['clips', '../systems/clips'],
  ['giveaways', '../systems/giveaways'],
  ['polls', '../systems/polls'],
  ['announcements', '../systems/announcements'],
  ['reminders', '../systems/reminders'],
  ['leveling', '../systems/leveling'],
  ['starboard', '../systems/starboard'],
  ['tempvoice', '../systems/tempvoice'],
  ['automation', '../systems/automation'],
  ['custom', '../systems/custom'],
  ['backups', '../systems/backups'],
  ['setup', '../systems/setup'],
  ['renamer', '../systems/renamer'],
  ['rolePanels', '../systems/rolePanels'],
  ['templates', '../systems/templates'],
  ['tempRoles', '../systems/tempRoles'],
  ['diagnostics', '../systems/diagnostics'],
  ['control', '../systems/control'],
  ['staffAccess', '../services/staffAccess'],
  ['backupCommand', '../commands/backup'],
  ['staffCommand', '../commands/staff'],
];

function load() {
  return MODULES.map(([name, file]) => {
    const exported = require(file);
    const manifest = exported?.manifest;
    if (!isManifest(manifest)) throw new Error(`Module ${name} (${file}) does not export a manifest`);
    if (manifest.name !== name) throw new Error(`Module ${file} declares name "${manifest.name}", expected "${name}"`);
    return manifest;
  });
}

module.exports = { MODULES, load };
