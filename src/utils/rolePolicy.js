'use strict';

/**
 * The configured Member access role is reserved for the join workflow.
 * It must never be exposed as a self-assignable, staff, automation, or level
 * reward role. This helper keeps that policy consistent across modules.
 */
function isAutomaticMemberRole(roleId, configuredMemberRoleId) {
  return Boolean(roleId && configuredMemberRoleId) && String(roleId) === String(configuredMemberRoleId);
}

// Roles carrying member-management, moderation, security or mass-mention
// permissions must never be handed out automatically by XP or workflows.
const ELEVATED_PERMISSION_MASK = [
  1n << 1n,  // Kick Members
  1n << 2n,  // Ban Members
  1n << 3n,  // Administrator
  1n << 4n,  // Manage Channels
  1n << 5n,  // Manage Guild
  1n << 7n,  // View Audit Log
  1n << 13n, // Manage Messages
  1n << 17n, // Mention Everyone
  1n << 22n, // Mute Members
  1n << 23n, // Deafen Members
  1n << 24n, // Move Members
  1n << 27n, // Manage Nicknames
  1n << 28n, // Manage Roles
  1n << 29n, // Manage Webhooks
  1n << 33n, // Manage Events
  1n << 40n, // Moderate Members
].reduce((mask, bit) => mask | bit, 0n);

function hasElevatedPermissions(role) {
  try {
    const bits = BigInt(role?.permissions?.bitfield ?? role?.permissions ?? 0n);
    return (bits & ELEVATED_PERMISSION_MASK) !== 0n;
  } catch {
    return false;
  }
}

const STAFF_ROLE_EXCLUDE = /(?:junior|\bjr\b|trial|trainee|not[-\s]*trusted|ticket[-\s]*ping|customer|verified|booster|payment|applicant|application|notification|notify|\bbot\b|automation|former|inactive)/i;
const STAFF_ROLE_TOKENS = new Set(['support', 'staff', 'moderator', 'moderators', 'mod', 'mods', 'moderation', 'helper', 'helpers']);
const MODERATOR_ROLE_TOKENS = new Set(['moderator', 'moderators', 'mod', 'mods', 'moderation']);

function normalizeRoleName(name) {
  return String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function roleTokens(role) {
  return normalizeRoleName(role?.name).split('-').filter(Boolean);
}

function isRecognizedStaffRole(role) {
  if (!role || role.managed || STAFF_ROLE_EXCLUDE.test(String(role.name || ''))) return false;
  const tokens = roleTokens(role);
  return tokens.some((token) => STAFF_ROLE_TOKENS.has(token));
}

function isRecognizedModeratorRole(role) {
  if (!isRecognizedStaffRole(role)) return false;
  return roleTokens(role).some((token) => MODERATOR_ROLE_TOKENS.has(token));
}

// These exact role names are the explicit EREBUS owner role already protected
// by channel-access policy. Keep owner-role authorization consistent with that policy.
function isRecognizedOwnerRole(role) {
  return ['owner', 'erebus-owner', 'server-owner'].includes(normalizeRoleName(role?.name));
}


function memberRoleIds(member) {
  const roles = member?.roles;
  if (roles?.cache?.keys) return [...roles.cache.keys()].map(String);
  if (Array.isArray(roles)) return roles.map(String);
  if (Array.isArray(roles?._roles)) return roles._roles.map(String);
  if (Array.isArray(member?._roles)) return member._roles.map(String);
  return [];
}

/**
 * Resolve a runtime command-access level from either a cached GuildMember or
 * Discord's raw interaction-member payload. This deliberately does not depend
 * on a cached GuildMember instance: raw payloads carry role IDs as strings.
 */
function resolveAccessLevel(member, guild, {
  ownerIds = [],
  staffRoleIds = [],
  adminRoleIds = [],
} = {}) {
  if (!member) return 0;
  const userId = String(member.id || member.user?.id || '');
  if (userId && (String(guild?.ownerId || '') === userId || new Set([...ownerIds].map(String)).has(userId))) return 4;

  try {
    const permissions = member.permissions;
    const raw = permissions?.bitfield ?? permissions;
    if (raw !== undefined && raw !== null && (BigInt(raw) & (1n << 3n)) !== 0n) return 3;
    if (permissions?.has?.(1n << 3n)) return 3;
  } catch { /* role grants below remain usable for raw API payloads */ }

  const roleIds = new Set(memberRoleIds(member));
  const roleCache = guild?.roles?.cache;
  if ([...roleIds].some((id) => isRecognizedOwnerRole(roleCache?.get?.(id)))) return 4;
  if ([...adminRoleIds].some((id) => roleIds.has(String(id)))) return 3;

  // staffRoleIds has already been filtered against the server's explicit
  // exclusion list. Do not re-add excluded roles at this final boundary.
  const recognizedIds = new Set([...staffRoleIds].map(String));
  const moderatorIds = new Set([...recognizedIds].filter((id) => {
    const role = roleCache?.get?.(id);
    return isRecognizedModeratorRole(role);
  }));
  if ([...moderatorIds].some((id) => roleIds.has(id))) return 2;
  if ([...recognizedIds].some((id) => roleIds.has(id))) return 1;
  return 0;
}

function filterStaffRoleIds(roleIds, guildId, configuredMemberRoleId) {
  if (!Array.isArray(roleIds)) return [];
  const seen = new Set();
  return roleIds
    .map(String)
    .filter((id) => {
      if (!id || id === String(guildId) || isAutomaticMemberRole(id, configuredMemberRoleId) || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

module.exports = { isAutomaticMemberRole, hasElevatedPermissions, isRecognizedStaffRole, isRecognizedModeratorRole, isRecognizedOwnerRole, normalizeRoleName, memberRoleIds, resolveAccessLevel, filterStaffRoleIds };
