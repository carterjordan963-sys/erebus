'use strict';

/**
 * EREBUS authorization.
 *
 * Tiers: member < staff < (moderator | manager) < admin < owner.
 *
 * Moderator and Staff Manager are parallel lanes above Staff, as in 5.x
 * where "Moderator" and "Staff Manager" had separate command scopes: a Staff
 * Manager does not inherit moderation tools and a Moderator does not inherit
 * management tools. Administrator and Owner include both. Work both lanes
 * share (queues, announcements, reviews) uses the `senior` policy. Compare
 * tiers with satisfies()/has()/outranks(), never by number alone.
 *
 * A tier comes only from identity or explicit configuration:
 *
 *   owner      the server owner, a bot owner (DISCORD_OWNER_IDS, or the
 *              application's owner/team when that is unset), or a role saved
 *              by ID in `owner.roles`;
 *   admin …    roles saved by ID in `admin.roles`, `manager.roles`,
 *   staff      `moderator.roles` and `staff.roles`.
 *
 * Role *names* never grant access in 6.0, and Discord's Administrator
 * permission alone does not grant an EREBUS tier. 5.4.1 granted both: role
 * names gave staff levels and Discord's Administrator permission gave its
 * admin level. migrateLegacyRoles() converts those grants once per server
 * into explicit role IDs (roles carrying Administrator become Administrator
 * roles), with an audit record, so nobody loses access on upgrade and later
 * renames or permission changes grant nothing.
 *
 * Bot owners are global identities; server owners are owners of their own
 * server only. (5.x added every server's owner to the global owner list when
 * the application owner could not be read — that conflation is gone.)
 */
const config = require('../config');
const settings = require('../core/settings');
const { AuthorizationError, UserError } = require('../core/errors');
const policies = require('./policies');
const {
  memberRoleIds,
  normalizeRoleName,
  isRecognizedStaffRole,
  isRecognizedModeratorRole,
  filterStaffRoleIds,
} = require('../utils/rolePolicy');

const TIERS = Object.freeze({ member: 0, staff: 1, moderator: 2, manager: 3, admin: 4, owner: 5 });
const TIER_NAMES = Object.freeze(Object.keys(TIERS));
const ALIASES = Object.freeze({ user: 'member', everyone: 'member' });
const ROLE_KEYS = Object.freeze({
  owner: 'owner.roles',
  admin: 'admin.roles',
  manager: 'manager.roles',
  moderator: 'moderator.roles',
  staff: 'staff.roles',
});
const LABELS = Object.freeze({
  member: 'Member', staff: 'Staff', moderator: 'Moderator', manager: 'Staff Manager', admin: 'Administrator', owner: 'Owner',
});
const LEGACY_OWNER_NAMES = new Set(['owner', 'erebus-owner', 'server-owner']);
const LEGACY_MANAGER = /staff-manager|team-manager/;
const LEGACY_MODERATOR = /(?:^|-)moderator(?:-|$)|(?:^|-)mods?(?:-|$)|moderation/;
const MODERATION_QUEUES = new Set(['report', 'staff-report', 'appeal', 'moderation']);

function tierKey(name) {
  const key = ALIASES[name] || name;
  if (!Object.hasOwn(TIERS, key)) throw new TypeError(`Unknown authorization tier: ${name}`);
  return key;
}

function tierValue(name) {
  return TIERS[tierKey(name)];
}

function article(label) {
  return /^[AEIOU]/.test(label) ? 'an' : 'a';
}

function isBotOwner(userId) {
  return Boolean(userId) && config.ownerSet.has(String(userId));
}

function guildIdOf(member, guild) {
  return String(guild?.id || member?.guild?.id || member?.guildId || '');
}

function userIdOf(member) {
  return String(member?.id || member?.user?.id || '');
}

function hasDiscordAdministrator(member) {
  try {
    const raw = member?.permissions?.bitfield ?? member?.permissions;
    if (raw !== undefined && raw !== null && (BigInt(raw) & (1n << 3n)) !== 0n) return true;
  } catch { /* fall through */ }
  try { return Boolean(member?.permissions?.has?.(1n << 3n)); } catch { return false; }
}

/** Role IDs mapped to a tier, minus @everyone and the automatic Member role. */
function roleIds(guildId, tier) {
  const key = ROLE_KEYS[tierKey(tier)];
  if (!key || !guildId) return [];
  return filterStaffRoleIds(settings.list(guildId, key), guildId, settings.get(guildId, 'roles.member', null));
}

function mapping(guildId) {
  return Object.fromEntries(Object.keys(ROLE_KEYS).map((tier) => [tier, roleIds(guildId, tier)]));
}

/**
 * Resolve a member's tier and *why* they have it. Works with cached
 * GuildMembers and with raw interaction member payloads (role ID arrays).
 */
function resolve(member, guild = null) {
  const userId = userIdOf(member);
  const guildId = guildIdOf(member, guild);
  const base = {
    tier: 'member', value: 0, label: LABELS.member, source: 'none', roleId: null,
    botOwner: false, serverOwner: false, discordAdministrator: hasDiscordAdministrator(member),
  };
  if (!userId) return base;
  const serverOwner = Boolean(guild?.ownerId) && String(guild.ownerId) === userId;
  if (isBotOwner(userId)) return { ...base, tier: 'owner', value: TIERS.owner, label: LABELS.owner, source: 'bot-owner', botOwner: true, serverOwner };
  if (serverOwner) return { ...base, tier: 'owner', value: TIERS.owner, label: LABELS.owner, source: 'server-owner', serverOwner: true };
  if (!guildId) return base;
  const held = new Set(memberRoleIds(member));
  for (const tier of ['owner', 'admin', 'manager', 'moderator', 'staff']) {
    const match = roleIds(guildId, tier).find((id) => held.has(id));
    if (!match) continue;
    const result = { ...base, tier, value: TIERS[tier], label: LABELS[tier], source: 'role', roleId: match };
    // Holding both parallel lanes keeps both (a Staff Manager who is also a Moderator).
    if (tier === 'manager' && roleIds(guildId, 'moderator').some((id) => held.has(id))) {
      result.also = ['moderator'];
      result.label = `${LABELS.manager} and ${LABELS.moderator}`;
    }
    return result;
  }
  return base;
}

function levelOf(member, guild = null) {
  return resolve(member, guild).value;
}

/** Does a holder of actorTier meet requiredTier? (Lane-aware; see the header.) */
function satisfies(actorTier, requiredTier) {
  const actor = tierKey(actorTier);
  const required = tierKey(requiredTier);
  if (TIERS[actor] < TIERS[required]) return false;
  return !(required === 'moderator' && actor === 'manager');
}

/** Is actorTier strictly above targetTier? Used for "who may assign which tier". */
function outranks(actorTier, targetTier) {
  const actor = tierKey(actorTier);
  const target = tierKey(targetTier);
  return actor !== target && satisfies(actor, target);
}

/** Moderator lane, Staff Manager lane, or anything above both. */
function isSenior(tier) {
  return satisfies(tier, 'moderator') || satisfies(tier, 'manager');
}

/** Does a resolved member (from resolve()) meet a tier or the 'senior' policy? */
function meets(current, needed) {
  const tiers = [current.tier, ...(current.also || [])];
  return tiers.some((tier) => (needed === 'senior' ? isSenior(tier) : satisfies(tier, needed)));
}

function has(member, guild, tier) {
  return meets(resolve(member, guild), tier === 'senior' ? 'senior' : tierKey(tier));
}

function denial(label, needed, current) {
  if (needed === 'moderator' && current.tier === 'manager' && !(current.also || []).includes('moderator')) {
    return `${label} needs the Moderator tier. The Staff Manager tier does not include moderation tools; Administrators have both.`;
  }
  if (needed === 'senior') {
    return `${label} needs the Moderator or Staff Manager tier or higher. You are ${article(current.label)} ${current.label} here.`;
  }
  return `${label} needs the ${LABELS[needed]} tier or higher. You are ${article(current.label)} ${current.label} here.`;
}

function describeSource(result) {
  if (result.source === 'bot-owner') return 'bot owner';
  if (result.source === 'server-owner') return 'server owner';
  if (result.source === 'role') return `<@&${result.roleId}>`;
  return 'no EREBUS role';
}

function requireTier(member, guild, tier, hint) {
  const needed = tier === 'senior' ? 'senior' : tierKey(tier);
  const current = resolve(member, guild);
  if (meets(current, needed)) return current;
  throw new AuthorizationError(hint || denial('This', needed, current), { policy: needed, missing: needed });
}

/** Only the server owner or a bot owner (not owner-role holders). */
function requirePrincipalOwner(member, guild, hint) {
  const current = resolve(member, guild);
  if (current.botOwner || current.serverOwner) return current;
  throw new AuthorizationError(hint || 'Only the server owner can change this.', { policy: 'principal-owner' });
}

function archiveRoleIds(guildId) {
  const memberRole = settings.get(guildId, 'roles.member', null);
  return filterStaffRoleIds([...roleIds(guildId, 'admin'), ...settings.list(guildId, 'ticket.archiveRoles')], guildId, memberRole);
}

function canReadTicketArchive(member, guild) {
  if (!member || !guild) return false;
  if (levelOf(member, guild) >= TIERS.owner) return true;
  const userId = userIdOf(member);
  const individualReaders = settings.get(guild.id, 'ticket.archiveMembers', []);
  if (Array.isArray(individualReaders) && individualReaders.map(String).includes(userId)) return true;
  const allowed = new Set(archiveRoleIds(guild.id));
  return memberRoleIds(member).some((id) => allowed.has(id));
}

/** Can this member approve/close this ticket's queue? */
function canResolveTicket(member, guild, ticket) {
  if (!guild || !member || String(ticket?.guild_id) !== String(guild.id)) return false;
  const current = resolve(member, guild);
  if (current.value >= TIERS.admin) return true;
  if (current.value < TIERS.staff) return false;
  const configured = settings.get(guild.id, `ticket.approvalRoles.${ticket.category}`, null);
  if (Array.isArray(configured)) {
    const held = new Set(memberRoleIds(member));
    return configured.map(String).some((id) => held.has(id));
  }
  if (meets(current, 'manager')) return true;
  const queue = String(ticket.category || '').toLowerCase().replace(/_/g, '-');
  if (MODERATION_QUEUES.has(queue)) return meets(current, 'moderator');
  // Support queues belong to the Staff (Support) tier, as in 5.x queue routing:
  // a Moderator resolves them only when they also hold a Staff role.
  if (current.tier === 'staff') return true;
  const held = new Set(memberRoleIds(member));
  return roleIds(guild.id, 'staff').some((id) => held.has(id));
}

/** Booleans for code that branches on capability rather than a single tier. */
function profile(member, guild) {
  const current = resolve(member, guild);
  return {
    tier: current.tier,
    staff: meets(current, 'staff'),
    moderator: meets(current, 'moderator'),
    manager: meets(current, 'manager'),
    senior: meets(current, 'senior'),
    admin: meets(current, 'admin'),
    owner: meets(current, 'owner'),
  };
}

function authorizePolicy(member, guild, policy, label = 'This action') {
  if (!policy || policy === 'everyone') return true;
  if (policy === 'archive') {
    if (canReadTicketArchive(member, guild)) return true;
    throw new AuthorizationError('The ticket transcript archive needs separate archive access. Ask the server owner.', { policy });
  }
  const needed = policy === 'senior' ? 'senior' : tierKey(policy);
  const current = resolve(member, guild);
  if (meets(current, needed)) return true;
  throw new AuthorizationError(denial(label, needed, current), { policy: needed, missing: needed });
}

function authorizeCommand(interaction) {
  if (!interaction?.guild) throw new UserError('EREBUS commands work inside a server.');
  const path = policies.subcommandPath(interaction);
  const policy = policies.forCommand(interaction.commandName, path);
  if (!policy) throw new UserError('This command has no access policy in this release, so it is disabled. Report this to the server owner.');
  return authorizePolicy(interaction.member, interaction.guild, policy, `/${[interaction.commandName, path].filter(Boolean).join(' ')}`);
}

function authorizeRoute(interaction, policy) {
  if (!interaction?.guild) throw new UserError('This control works inside a server.');
  return authorizePolicy(interaction.member, interaction.guild, policy, 'This control');
}

/** Map a role to a tier (or remove it from every tier with tier = null). */
function assignRole(guildId, roleId, tier) {
  const id = String(roleId);
  const changed = {};
  for (const [name, key] of Object.entries(ROLE_KEYS)) {
    const current = settings.list(guildId, key);
    const next = current.filter((value) => value !== id);
    if (tier && tierKey(tier) === name) next.push(id);
    if (next.length !== current.length || (tier && tierKey(tier) === name && !current.includes(id))) {
      settings.set(guildId, key, next);
      changed[name] = next;
    }
  }
  return changed;
}

/**
 * One-time conversion of 5.x name-based grants into explicit role IDs.
 * Returns what was added (or null when already done for this server).
 */
function migrateLegacyRoles(guild, { record } = {}) {
  const guildId = String(guild.id);
  if (settings.get(guildId, 'authz.legacyMigrated', null)) return null;
  const memberRole = settings.get(guildId, 'roles.member', null);
  const excluded = new Set(settings.list(guildId, 'staff.roles.excluded'));
  const explicitStaff = new Set(settings.list(guildId, 'staff.roles'));
  const added = { owner: [], admin: [], manager: [], moderator: [], staff: [] };
  for (const role of guild.roles?.cache?.values?.() || []) {
    const id = String(role.id);
    if (role.managed || id === guildId || id === String(memberRole || '')) continue;
    const name = normalizeRoleName(role.name);
    if (LEGACY_OWNER_NAMES.has(name)) {
      added.owner.push(id);
      continue;
    }
    // 5.4.1 gave its admin level to anyone holding Discord's Administrator
    // permission, before looking at names or exclusions.
    if (hasDiscordAdministrator(role)) {
      added.admin.push(id);
      continue;
    }
    if (excluded.has(id)) continue;
    const byName = isRecognizedStaffRole(role);
    if (!byName && !explicitStaff.has(id)) continue;
    if (LEGACY_MANAGER.test(name)) added.manager.push(id);
    else if (isRecognizedModeratorRole(role) || LEGACY_MODERATOR.test(name)) added.moderator.push(id);
    else if (!explicitStaff.has(id)) added.staff.push(id);
  }
  for (const [tier, ids] of Object.entries(added)) {
    if (!ids.length) continue;
    const key = ROLE_KEYS[tier];
    settings.set(guildId, key, [...new Set([...settings.list(guildId, key), ...ids])]);
  }
  const summary = { at: Date.now(), release: config.version, added };
  settings.set(guildId, 'authz.legacyMigrated', summary);
  if (typeof record === 'function') record(summary);
  return summary;
}

module.exports = {
  TIERS,
  TIER_NAMES,
  LABELS,
  ROLE_KEYS,
  tierKey,
  tierValue,
  isBotOwner,
  hasDiscordAdministrator,
  roleIds,
  mapping,
  resolve,
  levelOf,
  satisfies,
  outranks,
  isSenior,
  meets,
  has,
  requireTier,
  requirePrincipalOwner,
  describeSource,
  archiveRoleIds,
  canReadTicketArchive,
  canResolveTicket,
  profile,
  authorizePolicy,
  authorizeCommand,
  authorizeRoute,
  assignRole,
  migrateLegacyRoles,
};
