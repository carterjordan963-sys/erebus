'use strict';

/**
 * Role panels: self-assignable roles from a menu.
 *
 * Modes
 *   toggle    picking a role adds it if missing and removes it if held
 *   single    one role from the panel at a time (picking replaces the other)
 *   add-only  roles can be picked but not removed from the panel
 * Optional limits: max_roles (how many panel roles one member may hold) and
 * required_role_id (only members with that role may use the panel).
 *
 * Safety: a role can be offered only if it is an ordinary role below EREBUS,
 * not managed by an integration, without moderation or administration
 * permissions, not mapped to an access tier and not the automatic Member
 * role. Roles are re-checked every time someone uses the panel, so a role
 * that later gains permissions stops being handed out.
 *
 * Custom IDs: e3:roles:pick:<menuId>, e3:roles:clear:<menuId>.
 */
const crypto = require('node:crypto');
const { PermissionFlagsBits } = require('discord.js');
const { defineModule } = require('../core/manifest');
const { cid } = require('../core/interactions');
const { db } = require('../db/connection');
const settings = require('../core/settings');
const locks = require('../core/locks');
const authz = require('../security/authz');
const audit = require('../services/audit');
const { UserError, discordCode, DISCORD_CODES } = require('../core/errors');
const ui = require('../ui/components');
const layouts = require('../ui/layouts');
const text = require('../ui/text');
const { RENDERER_VERSION, DESIGN_VERSION } = require('../ui/tokens');

const mod = defineModule('rolePanels', { description: 'Self-assignable role panels' });

const MODES = Object.freeze({ toggle: 'Pick to add, pick again to remove', single: 'One role at a time', 'add-only': 'Roles can be added, not removed' });
const KEY_RULE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_OPTIONS = 25;

/* ------------------------------------------------------------ data access */

function menu(guildId, key) {
  return db().prepare('SELECT * FROM role_menus WHERE guild_id = ? AND menu_key = ?').get(String(guildId), String(key)) || null;
}

function menuById(guildId, id) {
  return db().prepare('SELECT * FROM role_menus WHERE guild_id = ? AND id = ?').get(String(guildId), Number(id)) || null;
}

function options(menuId) {
  return db().prepare('SELECT * FROM role_menu_options WHERE menu_id = ? ORDER BY position, rowid').all(Number(menuId));
}

function list(guildId) {
  return db().prepare(`SELECT m.*, (SELECT COUNT(*) FROM role_menu_options o WHERE o.menu_id = m.id) AS option_count
    FROM role_menus m WHERE m.guild_id = ? ORDER BY m.menu_key`).all(String(guildId));
}

function requireMenu(guildId, key) {
  const row = menu(guildId, key);
  if (!row) throw new UserError(`There is no role panel called “${text.escape(key)}”. \`/rolepanel list\` shows them.`);
  return row;
}

/* --------------------------------------------------------------- safety */

/** Why a role cannot be offered, or null when it can. */
function roleProblem(guild, role) {
  if (!role) return 'that role no longer exists';
  if (role.id === guild.id) return '@everyone cannot be offered';
  if (role.managed) return `<@&${role.id}> is managed by an integration`;
  const dangerous = require('./security').dangerousPermissionsOf(role);
  if (dangerous.length || role.permissions.has(PermissionFlagsBits.ModerateMembers) || role.permissions.has(PermissionFlagsBits.ManageMessages)) {
    return `<@&${role.id}> has moderation or administration permissions`;
  }
  const me = guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) return 'EREBUS lacks the Manage Roles permission';
  if (me.roles.highest.position <= role.position) return `<@&${role.id}> is not below EREBUS’s highest role`;
  if (String(settings.get(guild.id, 'roles.member', '') || '') === role.id) return `<@&${role.id}> is the automatic Member role`;
  const tier = Object.entries(authz.ROLE_KEYS).find(([, key]) => settings.list(guild.id, key).includes(role.id));
  if (tier) return `<@&${role.id}> has the ${authz.LABELS[tier[0]]} access tier`;
  return null;
}

function parseEmoji(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const custom = /^<(a?):(\w{2,32}):(\d{15,25})>$/.exec(raw);
  if (custom) return { id: custom[3], name: custom[2], animated: Boolean(custom[1]) };
  if ([...raw].length <= 4 && !/[\w\s<>:]/.test(raw)) return { name: raw };
  throw new UserError('Use a single emoji, or a custom emoji from this server like <:name:123>.');
}

/* ---------------------------------------------------------------- editing */

function create(guild, { key, title, description = '', channelId, mode = 'toggle', maxRoles = null, requiredRoleId = null, actorId }) {
  const name = String(key || '').trim().toLowerCase();
  if (!KEY_RULE.test(name)) throw new UserError('Use a short key of lowercase letters, numbers and dashes (for example `games`).');
  if (!Object.hasOwn(MODES, mode)) throw new UserError('Mode must be toggle, single or add-only.');
  if (menu(guild.id, name)) throw new UserError(`A role panel called “${name}” already exists.`);
  const limited = maxRoles !== null && maxRoles !== undefined;
  if (limited && (!Number.isInteger(Number(maxRoles)) || maxRoles < 1 || maxRoles > MAX_OPTIONS)) throw new UserError('Max roles must be between 1 and 25.');
  const limit = limited ? Number(maxRoles) : 0; // no limit is stored as 0 (NOT NULL DEFAULT 0)
  const now = Date.now();
  db().prepare(`INSERT INTO role_menus (guild_id, menu_key, channel_id, title, description, exclusive, active, created_at, updated_at, mode, max_roles, required_role_id, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`).run(guild.id, name, String(channelId), text.truncate(title, 100), text.truncate(description, 1000) || null,
    mode === 'single' ? 1 : 0, now, now, mode, limit, requiredRoleId, actorId);
  audit.record({ guildId: guild.id, kind: 'rolepanel.create', actorId, channelId, detail: { key: name, mode } });
  return menu(guild.id, name);
}

function addOption(guild, key, { role, label, description = '', emoji = '', actorId }) {
  const row = requireMenu(guild.id, key);
  const problem = roleProblem(guild, role);
  if (problem) throw new UserError(`That role cannot be offered: ${problem}.`);
  const existing = options(row.id);
  if (existing.length >= MAX_OPTIONS && !existing.some((option) => option.role_id === role.id)) throw new UserError('A role panel can offer at most 25 roles.');
  const parsed = parseEmoji(emoji);
  db().prepare(`INSERT INTO role_menu_options (menu_id, role_id, label, description, emoji, position) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (menu_id, role_id) DO UPDATE SET label = excluded.label, description = excluded.description, emoji = excluded.emoji`)
    .run(row.id, role.id, text.truncate(label || role.name, 80), text.truncate(description, 100) || null, parsed ? JSON.stringify(parsed) : null, existing.length);
  db().prepare('UPDATE role_menus SET updated_at = ?, updated_by = ? WHERE id = ?').run(Date.now(), actorId, row.id);
  audit.record({ guildId: guild.id, kind: 'rolepanel.option-add', actorId, targetId: role.id, detail: { key: row.menu_key } });
  return options(row.id);
}

function removeOption(guild, key, roleId, actorId) {
  const row = requireMenu(guild.id, key);
  const changed = db().prepare('DELETE FROM role_menu_options WHERE menu_id = ? AND role_id = ?').run(row.id, String(roleId)).changes;
  if (!changed) throw new UserError('That role is not on this panel.');
  db().prepare('UPDATE role_menus SET updated_at = ?, updated_by = ? WHERE id = ?').run(Date.now(), actorId, row.id);
  audit.record({ guildId: guild.id, kind: 'rolepanel.option-remove', actorId, targetId: String(roleId), detail: { key: row.menu_key } });
  return options(row.id);
}

/* -------------------------------------------------------------- rendering */

function render(row, opts) {
  const lines = opts.map((option) => {
    const emoji = option.emoji ? JSON.parse(option.emoji) : null;
    const mark = emoji ? (emoji.id ? `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}> ` : `${emoji.name} `) : '';
    return `${mark}**${text.escape(option.label)}**${option.description ? ` · ${text.escape(option.description)}` : ''}`;
  });
  const how = row.mode === 'single'
    ? 'Pick one. Picking another replaces it.'
    : row.mode === 'add-only'
      ? 'Pick the roles you want. Ask staff to remove one.'
      : `Pick roles to add them; pick one you have to remove it.${row.max_roles ? ` You can hold up to ${row.max_roles}.` : ''}`;
  const controls = [];
  if (opts.length) {
    controls.push(ui.actionRow(ui.select(cid('roles', 'pick', row.id), row.mode === 'single' ? 'Choose a role' : 'Choose roles',
      opts.map((option) => ({ label: option.label, value: option.role_id, description: option.description || undefined, emoji: option.emoji ? JSON.parse(option.emoji) : undefined })),
      { minValues: 1, maxValues: row.mode === 'single' ? 1 : Math.min(opts.length, row.max_roles || opts.length) })));
    if (row.mode !== 'add-only') controls.push(ui.actionRow(ui.button(cid('roles', 'clear', row.id), 'Remove all of these roles', 2)));
  }
  const body = ui.message([layouts.card({
    eyebrow: 'Roles',
    title: row.title,
    description: row.description || '',
    sections: [
      { title: 'Available roles', body: lines.length ? lines.join('\n') : 'No roles have been added yet.' },
      { title: 'How it works', body: `${how}${row.required_role_id ? `\nOnly members with <@&${row.required_role_id}> can use this panel.` : ''}` },
    ],
    controls,
    footer: 'Changes are private and apply instantly',
  })]);
  const hash = crypto.createHash('sha256').update(JSON.stringify({ c: body.components, d: DESIGN_VERSION, r: RENDERER_VERSION })).digest('hex');
  return { body, hash };
}

/** Post or update the panel message. Returns 'created' | 'updated' | 'current'. */
async function publish(client, guild, key, { channel = null, actorId } = {}) {
  const row = requireMenu(guild.id, key);
  const opts = options(row.id);
  if (!opts.length) throw new UserError('Add at least one role before publishing (`/rolepanel add`).');
  const target = channel || await guild.channels.fetch(String(row.channel_id)).catch(() => null);
  if (!target?.isTextBased?.()) throw new UserError('The panel’s channel no longer exists. Publish it with a channel.');
  const me = guild.members.me;
  const missing = ['ViewChannel', 'SendMessages', 'EmbedLinks'].filter((perm) => !target.permissionsFor(me)?.has(PermissionFlagsBits[perm]));
  if (missing.length) throw new UserError(`EREBUS needs ${missing.join(', ')} in <#${target.id}>.`);
  const { body, hash } = render(row, opts);

  let outcome = 'created';
  let message = null;
  if (row.message_id && String(row.channel_id) === String(target.id)) {
    message = await target.messages.fetch(String(row.message_id)).catch((error) => (discordCode(error) === DISCORD_CODES.UNKNOWN_MESSAGE ? null : Promise.reject(error)));
    if (message && row.content_hash === hash) outcome = 'current';
    else if (message) {
      await message.edit({ components: body.components, flags: body.flags, allowedMentions: { parse: [] } });
      outcome = 'updated';
    }
  } else if (row.message_id) {
    const old = await guild.channels.fetch(String(row.channel_id)).catch(() => null);
    await old?.messages?.delete?.(String(row.message_id)).catch(() => {});
  }
  if (!message) message = await target.send(body);
  db().prepare('UPDATE role_menus SET channel_id = ?, message_id = ?, content_hash = ?, active = 1, updated_at = ?, updated_by = ? WHERE id = ?')
    .run(target.id, message.id, hash, Date.now(), actorId || null, row.id);
  if (outcome !== 'current') audit.record({ guildId: guild.id, kind: 'rolepanel.publish', actorId, channelId: target.id, detail: { key: row.menu_key, outcome } });
  return { outcome, channelId: target.id, messageId: message.id };
}

async function remove(client, guild, key, actorId) {
  const row = requireMenu(guild.id, key);
  if (row.message_id) {
    const channel = await guild.channels.fetch(String(row.channel_id)).catch(() => null);
    await channel?.messages?.delete?.(String(row.message_id)).catch(() => {});
  }
  db().prepare('DELETE FROM role_menus WHERE id = ?').run(row.id);
  audit.record({ guildId: guild.id, kind: 'rolepanel.delete', actorId, detail: { key: row.menu_key } });
}

/* ----------------------------------------------------------- member use */

function memberCanUse(member, row) {
  if (row.required_role_id && !member.roles.cache.has(String(row.required_role_id))) {
    throw new UserError(`You need <@&${row.required_role_id}> to use this panel.`);
  }
}

async function apply(interaction, row, picked, { clear = false } = {}) {
  const guild = interaction.guild;
  const member = interaction.member?.roles?.cache ? interaction.member : await guild.members.fetch(interaction.user.id);
  memberCanUse(member, row);
  const opts = options(row.id);
  const offered = new Map(opts.map((option) => [option.role_id, option]));
  const held = opts.filter((option) => member.roles.cache.has(option.role_id)).map((option) => option.role_id);
  const add = [];
  const removeIds = [];
  const skipped = [];

  if (clear) {
    if (row.mode === 'add-only') throw new UserError('Roles from this panel cannot be removed here. Ask staff.');
    removeIds.push(...held);
  } else {
    const chosen = picked.filter((id) => offered.has(id));
    if (row.mode === 'single') {
      const [choice] = chosen;
      if (choice && !held.includes(choice)) add.push(choice);
      removeIds.push(...held.filter((id) => id !== choice));
    } else {
      for (const id of chosen) {
        if (held.includes(id)) {
          if (row.mode === 'toggle') removeIds.push(id);
        } else add.push(id);
      }
    }
  }

  const finalCount = held.length - removeIds.length + add.length;
  if (row.max_roles && row.mode !== 'single' && finalCount > row.max_roles) {
    throw new UserError(`You can hold up to ${row.max_roles} roles from this panel. Remove one first.`);
  }
  const blocked = new Set();
  for (const id of add) {
    const problem = roleProblem(guild, guild.roles.cache.get(id));
    if (!problem) continue;
    blocked.add(id);
    skipped.push(`${offered.get(id).label}: ${problem}`);
  }
  const addable = add.filter((id) => !blocked.has(id));
  const removable = [];
  for (const id of removeIds) {
    const role = guild.roles.cache.get(id);
    if (role && guild.members.me.roles.highest.position > role.position) removable.push(id);
    else skipped.push(`${offered.get(id)?.label || id}: ${role ? `<@&${id}> is not below EREBUS’s highest role` : 'that role no longer exists'}`);
  }

  if (addable.length) await member.roles.add(addable, `Role panel ${row.menu_key}`);
  if (removable.length) await member.roles.remove(removable, `Role panel ${row.menu_key}`);
  return { added: addable, removed: removable, skipped };
}

function summary(result) {
  const parts = [];
  if (result.added.length) parts.push(`Added ${result.added.map((id) => `<@&${id}>`).join(', ')}.`);
  if (result.removed.length) parts.push(`Removed ${result.removed.map((id) => `<@&${id}>`).join(', ')}.`);
  if (result.skipped.length) parts.push(`Not changed: ${result.skipped.join('; ')}.`);
  return parts.join('\n') || 'Nothing changed: you already have exactly those roles.';
}

async function handle(interaction, menuId, picked, options = {}) {
  const row = menuById(interaction.guildId, menuId);
  if (!row || !row.active) throw new UserError('This role panel is no longer active.');
  const key = `roles:${interaction.guildId}:${interaction.user.id}`;
  if (!locks.claim(key, 15_000)) throw new UserError('Your last role change is still being applied. Try again in a moment.');
  try {
    await interaction.deferReply({ ephemeral: true });
    const result = await apply(interaction, row, picked, options);
    await interaction.editReply(layouts.noticeMessage({ tone: result.skipped.length ? 'warning' : 'success', title: 'Your roles', body: summary(result) }));
  } finally {
    locks.release(key);
  }
}

mod.select('roles', 'pick', ({ interaction, args }) => handle(interaction, Number(args[0]), interaction.values || []));
mod.button('roles', 'clear', ({ interaction, args }) => handle(interaction, Number(args[0]), [], { clear: true }));

module.exports = {
  MODES,
  menu,
  list,
  options,
  roleProblem,
  parseEmoji,
  create,
  addOption,
  removeOption,
  render,
  publish,
  remove,
  apply,
  summary,
  manifest: mod.manifest,
};
