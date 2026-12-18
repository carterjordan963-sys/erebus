'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('automation');

const { db } = require('../db/connection');
const logger = require('../core/logger');
const { canManageRole, setting, staffRoles } = require('../services/permissions');
const { claimAutomationRun } = require('../utils/automationCooldown');
const { parse: parseJson } = require('../utils/safeJson');
const { isAutomaticMemberRole, hasElevatedPermissions } = require('../utils/rolePolicy');

/**
 * Automation engine.
 *
 * Workflows are rows with a trigger, conditions and an ordered action list. Two
 * safeguards keep them finite: an action that changes roles marks itself as
 * internal so role-triggered workflows ignore it, and each automation runs at
 * most once per member per cooldown window, recorded in the database.
 */
const TRIGGERS = ['member.join', 'message.contains', 'member.role_add'];
const ACTIONS = ['add_role', 'remove_role', 'send_message', 'dm_member'];

const internal = new Map();

function markInternal(guildId, userId, roleId) {
  internal.set(`${guildId}:${userId}:${roleId}`, Date.now() + 5_000);
}

function isInternal(guildId, userId, roleId) {
  const key = `${guildId}:${userId}:${roleId}`;
  const until = internal.get(key);
  if (!until) return false;
  if (until < Date.now()) {
    internal.delete(key);
    return false;
  }
  return true;
}

function parse(row) {
  return {
    ...row,
    conditions: parseJson(row.conditions, {}),
    actions: parseJson(row.actions, []),
  };
}

function list(guildId) {
  return db().prepare('SELECT * FROM automations WHERE guild_id = ? ORDER BY id ASC').all(guildId).map(parse);
}

function byTrigger(guildId, trigger) {
  return db()
    .prepare('SELECT * FROM automations WHERE guild_id = ? AND trigger = ? AND enabled = 1 ORDER BY id ASC')
    .all(guildId, trigger)
    .map(parse);
}

function add(guildId, { name, trigger, conditions = {}, actions = [], cooldownMs = 60_000, guild = null }) {
  if (!TRIGGERS.includes(trigger)) throw new Error(`Unknown trigger: ${trigger}`);
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 5) throw new Error('A workflow needs between one and five actions.');
  const memberRoleId = setting(guildId, 'roles.member', null);
  const configuredStaffRoles = new Set(staffRoles(guildId, guild));
  const cooldown = Number(cooldownMs);
  if (!Number.isFinite(cooldown) || cooldown < 0 || cooldown > 604_800_000) throw new Error('Workflow cooldown must be between 0 and 7 days.');
  for (const action of actions) {
    if (!action || !ACTIONS.includes(action.type)) throw new Error(`Unknown action: ${action?.type || 'missing'}`);
    if (['add_role', 'remove_role'].includes(action.type) && !/^\d{17,20}$/.test(String(action.roleId || ''))) throw new Error(`${action.type} needs a valid role ID.`);
    if (['add_role', 'remove_role'].includes(action.type) && isAutomaticMemberRole(action.roleId, memberRoleId)) {
      throw new Error('The automatic Member role is reserved for join assignment and cannot be changed by automation.');
    }
    if (['add_role', 'remove_role'].includes(action.type) && configuredStaffRoles.has(String(action.roleId))) {
      throw new Error('Staff roles must be assigned by authorized staff and cannot be changed by member-triggered automation.');
    }
    if (['add_role', 'remove_role'].includes(action.type) && guild) {
      const role = guild.roles.cache.get(String(action.roleId));
      if (!role || hasElevatedPermissions(role)) throw new Error('Automation cannot grant or remove roles with moderation, administration, management or mass-mention permissions.');
    }
    if (['send_message', 'dm_member'].includes(action.type) && (!String(action.body || '').trim() || String(action.body).length > 900)) throw new Error(`${action.type} needs message text no longer than 900 characters.`);
    if (action.type === 'send_message' && !/^\d{17,20}$/.test(String(action.channelId || ''))) throw new Error('Message actions need an explicit destination channel; EREBUS will never guess a public channel.');
  }
  const result = db()
    .prepare(
      `INSERT INTO automations (guild_id, name, trigger, conditions, actions, cooldown_ms, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
    )
    .run(guildId, name, trigger, JSON.stringify(conditions), JSON.stringify(actions), cooldown, Date.now());
  return Number(result.lastInsertRowid);
}

function remove(guildId, name) {
  return db().prepare('DELETE FROM automations WHERE guild_id = ? AND name = ?').run(guildId, name).changes > 0;
}

function toggle(guildId, name, enabled) {
  const result = db()
    .prepare('UPDATE automations SET enabled = ? WHERE guild_id = ? AND name = ?')
    .run(enabled ? 1 : 0, guildId, name);
  if (!result.changes) return null;
  return db().prepare('SELECT * FROM automations WHERE guild_id = ? AND name = ?').get(guildId, name);
}

function render(body, { guild, member }) {
  return String(body || '')
    .replace(/\{user\}/g, member ? `<@${member.id}>` : '')
    .replace(/\{name\}/g, member?.user?.username || '')
    .replace(/\{server\}/g, guild?.name || '');
}

function passes(automation, { guild, member, message }) {
  const conditions = automation.conditions || {};
  if (conditions.roleId && !member?.roles?.cache?.has(String(conditions.roleId))) return false;
  if (conditions.channelId && message && String(message.channelId) !== String(conditions.channelId)) return false;
  if (conditions.accountAgeDays && member?.user) {
    const days = (Date.now() - member.user.createdTimestamp) / 86_400_000;
    if (days < Number(conditions.accountAgeDays)) return false;
  }
  if (conditions.contains && message) {
    if (!String(message.content || '').toLowerCase().includes(String(conditions.contains).toLowerCase())) return false;
  }
  if (conditions.roleAddedId) {
    const added = conditions.roleAddedId;
    if (!member?.roles?.cache?.has(String(added))) return false;
  }
  return true;
}

function allowed(automation, now = Date.now()) {
  return claimAutomationRun(db(), automation.id, automation.subject || 'global', automation.cooldown_ms, now);
}

function disableUnsafeRoleWorkflow(automation, guild) {
  const blockedRoleAction = automation.actions.find((action) => {
    if (!['add_role', 'remove_role'].includes(action.type)) return false;
    const roleId = String(action.roleId || '');
    const role = guild.roles.cache.get(roleId);
    return isAutomaticMemberRole(roleId, setting(guild.id, 'roles.member', null))
      || staffRoles(guild.id, guild).includes(roleId)
      || !role
      || hasElevatedPermissions(role);
  });
  if (!blockedRoleAction) return false;
  db().prepare('UPDATE automations SET enabled = 0 WHERE id = ? AND guild_id = ?').run(automation.id, guild.id);
  logger.warn(`Disabled legacy workflow ${automation.name} in guild ${guild.id}: it targets a protected, elevated or missing role.`);
  return true;
}

async function execute(automation, context) {
  const { guild, member } = context;
  // Validate every role action before executing any side effect. This prevents
  // a legacy workflow from sending a message and only afterwards discovering
  // that a later action would grant a protected role.
  for (const action of automation.actions) {
    if (!['add_role', 'remove_role'].includes(action.type)) continue;
    const roleId = String(action.roleId || '');
    const role = guild.roles.cache.get(roleId);
    if (isAutomaticMemberRole(roleId, setting(guild.id, 'roles.member', null))) {
      throw new Error('The automatic Member role is reserved for join assignment and cannot be changed by automation.');
    }
    if (staffRoles(guild.id, guild).includes(roleId)) throw new Error('Staff roles cannot be changed by member-triggered automation.');
    if (!role || hasElevatedPermissions(role)) throw new Error('Automation cannot change a missing or elevated permission role.');
  }
  for (const action of automation.actions) {
    if (action.type === 'add_role' || action.type === 'remove_role') {
      const roleId = String(action.roleId || '');
      if (!roleId || !guild.roles.cache.has(roleId)) throw new Error(`Role action could not find role ${roleId || '(missing id)'}.`);
      if (!member) throw new Error('A member-triggered role action has no member context.');
      if (!canManageRole(guild, roleId)) throw new Error(`EREBUS cannot safely manage role ${roleId}; check role hierarchy and permissions.`);
      markInternal(guild.id, member.id, roleId);
      if (action.type === 'add_role') await member.roles.add(roleId, `Automation: ${automation.name}`);
      else await member.roles.remove(roleId, `Automation: ${automation.name}`);
    }
    if (action.type === 'send_message') {
      const destinationId = String(action.channelId);
      const welcomeChannelId = String(setting(guild.id, 'channels.welcome', '') || '');
      // The built-in welcome embed already announces and mentions the joining
      // member once. Suppress a second member.join workflow message in that
      // same channel while welcome is enabled; other join automations remain
      // available in their own destinations.
      if (automation.trigger === 'member.join'
        && setting(guild.id, 'welcome.enabled', true) !== false
        && welcomeChannelId
        && destinationId === welcomeChannelId) {
        logger.info(`Skipped duplicate join announcement from automation ${automation.name} in configured welcome channel ${welcomeChannelId}.`);
        continue;
      }
      const channel = await guild.channels.fetch(destinationId).catch(() => null);
      if (!channel?.isTextBased?.() || channel.isDMBased?.()) throw new Error(`Automation destination channel ${action.channelId} is unavailable.`);
      const botMember = guild.members.me;
      const permissions = channel.permissionsFor(botMember);
      if (!permissions?.has('ViewChannel') || !permissions?.has('SendMessages')) throw new Error(`EREBUS cannot send messages in automation destination ${channel.id}.`);
      await channel.send({
        content: render(action.body, context),
        allowedMentions: { parse: [], users: member?.id ? [member.id] : [] },
      });
    }
    if (action.type === 'dm_member') {
      if (!member) throw new Error('A private-message action has no member context.');
      await member.send({ content: render(action.body, context), allowedMentions: { parse: [] } });
    }
  }
  db().prepare('UPDATE automations SET runs = runs + 1 WHERE id = ?').run(automation.id);
}

async function run(guild, trigger, context) {
  if (!setting(guild.id, 'modules.automation', true)) return [];
  const fired = [];
  for (const automation of byTrigger(guild.id, trigger)) {
    if (disableUnsafeRoleWorkflow(automation, guild)) continue;
    const subject = context.member?.id || context.message?.author?.id || 'global';
    if (!passes(automation, context)) continue;
    if (!allowed({ ...automation, subject })) continue;
    try {
      await execute(automation, context);
      fired.push(automation.name);
    } catch (error) {
      logger.error(`Automation ${automation.name} failed`, error);
    }
  }
  return fired;
}

async function onMessage(message) {
  if (!message.guild || message.author?.bot || !setting(message.guild.id, 'modules.automation', true)) return [];
  const trigger = byTrigger(message.guild.id, 'message.contains');
  if (!trigger.length) return [];
  const context = {
    guild: message.guild,
    member: message.member,
    message,
  };
  const body = String(message.content || '').toLowerCase();
  const fired = [];
  for (const automation of trigger) {
    if (disableUnsafeRoleWorkflow(automation, message.guild)) continue;
    const needle = automation.conditions?.contains;
    if (needle && !body.includes(String(needle).toLowerCase())) continue;
    if (!passes(automation, context)) continue;
    if (!allowed({ ...automation, subject: message.author.id })) continue;
    try {
      await execute(automation, context);
      fired.push(automation.name);
    } catch (error) {
      logger.error(`Automation ${automation.name} failed`, error);
    }
  }
  return fired;
}

async function onMemberJoin(member) {
  return run(member.guild, 'member.join', { guild: member.guild, member });
}

async function onRoleAdd(member, roleId) {
  if (isInternal(member.guild.id, member.id, roleId) || !setting(member.guild.id, 'modules.automation', true)) return [];
  const automations = byTrigger(member.guild.id, 'member.role_add');
  const fired = [];
  for (const automation of automations) {
    if (String(automation.conditions?.roleAddedId || '') !== String(roleId)) continue;
    if (disableUnsafeRoleWorkflow(automation, member.guild)) continue;
    if (!allowed({ ...automation, subject: member.id })) continue;
    try {
      await execute(automation, { guild: member.guild, member });
      fired.push(automation.name);
    } catch (error) {
      logger.error(`Automation ${automation.name} failed`, error);
    }
  }
  return fired;
}

module.exports = { TRIGGERS, ACTIONS, list, byTrigger, add, remove, toggle, allowed, run, onMessage, onMemberJoin, onRoleAdd, render };

mod.on(require('discord.js').Events.GuildMemberAdd, (member) => onMemberJoin(member), { priority: 10, label: 'automation:on-join' });
mod.on(require('discord.js').Events.GuildMemberUpdate, async (before, after) => {
  const added = after.roles.cache.filter((role) => !before.roles.cache.has(role.id));
  for (const role of added.values()) await onRoleAdd(after, role.id);
}, { label: 'automation:on-role-add' });
mod.on(require('discord.js').Events.MessageCreate, (message) => {
  if (!message.guild || message.author?.bot) return undefined;
  return onMessage(message);
}, { priority: 20, label: 'automation:on-message' });

module.exports.manifest = mod.manifest;
