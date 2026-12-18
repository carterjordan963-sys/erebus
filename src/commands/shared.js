'use strict';

const { UserError, requireGuild, requireLevel } = require('../services/permissions');

/**
 * Guild-scoped commands all start with the same two checks. The router has
 * already applied the policy matrix (security/policies.js) before execute()
 * runs; a level given here is only a floor and is never stricter than that
 * matrix (tests/policies.test.js checks it).
 */
function guard(interaction, level) {
  requireGuild(interaction);
  if (level) requireLevel(interaction.member, level, undefined, interaction.guild);
}

async function member(interaction, optionName = 'member') {
  const user = interaction.options.getUser(optionName, true);
  const resolved = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!resolved) throw new UserError('That person is not in this server.');
  return resolved;
}

function channel(interaction, optionName = 'channel', required = true) {
  const channel = interaction.options.getChannel(optionName, required);
  return channel;
}

module.exports = { guard, member, channel };
