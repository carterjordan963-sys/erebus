'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('verification');

// Legacy verification records are retained for database compatibility. The
// public role-grant flow is retired: Member access is assigned on join.
const { db } = require('../db/connection');
const interactions = require('../core/interactions');
const embeds = require('../services/embeds');

mod.button('verify', 'go', async ({ reply }) => {
  return reply({ embeds: [embeds.info({
    title: 'Member access is automatic',
    description: 'EREBUS assigns the configured Member role when you join. This old verification button no longer grants roles. If your role is missing, open a support ticket.'
  })] });
});

function count(guildId) {
  return db().prepare('SELECT COUNT(*) AS n FROM verifications WHERE guild_id = ?').get(guildId).n;
}

module.exports = { count };

module.exports.manifest = mod.manifest;
