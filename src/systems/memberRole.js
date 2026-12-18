'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('memberRole');

const { PermissionFlagsBits } = require('discord.js');
const { setting } = require('../services/permissions');
const logger = require('../core/logger');

/** Assign the configured Member role on join; there is intentionally no public self-role flow. */
async function assignOnJoin(member) {
  if (!member?.guild || member.user?.bot) return { skipped: 'bot' };
  const roleId = setting(member.guild.id, 'roles.member', null);
  if (!roleId) return { skipped: 'not-configured' };

  const role = await member.guild.roles.fetch(String(roleId)).catch(() => null);
  const me = member.guild.members.me;
  if (!role || role.id === member.guild.id || role.managed || role.permissions.has(PermissionFlagsBits.Administrator)) {
    logger.warn(`Configured Member role is invalid in guild ${member.guild.id}`);
    return { ok: false, reason: 'invalid-role' };
  }
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles) || me.roles.highest.position <= role.position) {
    logger.warn(`Cannot assign configured Member role in guild ${member.guild.id}: missing ManageRoles or role hierarchy`);
    return { ok: false, reason: 'permission-or-hierarchy' };
  }
  if (member.roles.cache.has(role.id)) return { skipped: 'already-has-role' };

  await member.roles.add(role, 'EREBUS automatic Member role on join');
  return { ok: true, roleId: role.id };
}

module.exports = { assignOnJoin };

mod.on(require('discord.js').Events.GuildMemberAdd, (member) => assignOnJoin(member), { priority: 90, label: 'memberRole:assign-on-join' });

module.exports.manifest = mod.manifest;
