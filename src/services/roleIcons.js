'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Standard roles have exact name mappings. Unassigned artwork is listed with an empty mapping.
const ROLE_ICON_VERSION = 'erebus-white-icons-transparent-v3';
const ROLE_ICON_DIRECTORY = path.join(__dirname, '..', '..', 'assets', 'role-icons');

const ROLE_ICON_DEFINITIONS = [
  { key: 'carl-bot', names: ['carl bot'], file: '01_CarlBot_Robot.png', label: 'Robot' },
  { key: 'custom-star', names: [], file: '02_Star.png', label: 'Star' },
  { key: 'erebus-trident', names: [], file: '03_EREBUS_Trident.png', label: 'EREBUS trident' },
  { key: 'owner-crown', names: ['erebus owner'], file: '04_Owner_Crown.png', label: 'Owner crown' },
  { key: 'ticket-tool', names: ['ticket tool'], file: '05_TicketTool_Ticket.png', label: 'Ticket' },
  { key: 'media-manager', names: ['erebus media manager'], file: '06_MediaManager_Grid.png', label: 'Media grid' },
  { key: 'moderator', names: ['erebus moderator'], file: '07_Moderator_Shield.png', label: 'Moderator shield' },
  { key: 'staff-manager', names: ['erebus staff manager'], file: '08_StaffManager_ID.png', label: 'Staff badge' },
  { key: 'support', names: ['erebus support'], file: '09_Support_Headset.png', label: 'Headset' },
  { key: 'og', names: ['og'], file: '10_OG_LaurelStar.png', label: 'OG laurel' },
  { key: 'custom-mark', names: [], file: '11_Claw_Mark.png', label: 'Claw mark' },
  { key: 'custom-burger', names: [], file: '12_Burger.png', label: 'Burger' },
  { key: 'media', names: ['erebus media'], file: '13_Media_Play.png', label: 'Media play' },
  { key: 'customer', names: ['erebus customer'], file: '14_Customer_Coin.png', label: 'Customer coin' },
  { key: 'erebus-verified', names: [], file: '15_Erebus_Verified.png', label: 'Erebus verified' },
  { key: 'member', names: ['erebus member'], file: '16_Member_User.png', label: 'Member' },
  { key: 'synthetic-owner', names: ['synthetic owner', 'erebus synthetic owner'], file: '17_Synthetic_Owner.png', label: 'Synthetic owner controller' },
  { key: 'partner', names: ['partner', 'erebus partner'], file: '18_Partner_Handshake.png', label: 'Partner handshake' },
];

function normalizeRoleName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stripLeadingDecoration(value) {
  return String(value || '').trim().replace(/^[^\p{L}\p{N}]+/u, '').trim();
}

function definitionForRole(role) {
  if (!role || !role.name) return null;
  const raw = String(role.name).trim();
  const plain = stripLeadingDecoration(raw);
  const normalized = normalizeRoleName(plain);

  // The two EREBUS role spellings have distinct icons: an all-caps bot
  // role and a title-case community/verified role. Keep their icons distinct.
  if (normalized === 'erebus') {
    return plain === plain.toUpperCase()
      ? ROLE_ICON_DEFINITIONS.find((item) => item.key === 'erebus-trident')
      : ROLE_ICON_DEFINITIONS.find((item) => item.key === 'erebus-verified');
  }

  return ROLE_ICON_DEFINITIONS.find((item) => item.names.includes(normalized)) || null;
}

function planRoleIconAssignments(guild) {
  const roles = guild?.roles?.cache ? [...guild.roles.cache.values()] : [];
  const matched = new Set();
  const targets = [];

  for (const role of roles) {
    const definition = definitionForRole(role);
    if (!definition || matched.has(definition.key)) continue;
    matched.add(definition.key);
    targets.push({
      roleId: String(role.id),
      roleName: String(role.name),
      iconKey: definition.key,
      iconFile: definition.file,
      iconLabel: definition.label,
      managed: Boolean(role.managed),
      editable: Boolean(role.editable),
      alreadyHasIcon: Boolean(role.icon || role.unicodeEmoji),
    });
  }

  const missing = ROLE_ICON_DEFINITIONS
    .filter((definition) => !matched.has(definition.key))
    .map((definition) => ({ iconKey: definition.key, iconLabel: definition.label }));

  return {
    featureAvailable: Array.isArray(guild?.features) && guild.features.includes('ROLE_ICONS'),
    targets,
    missing,
  };
}

function normaliseRoleIconPlan(value) {
  const targets = Array.isArray(value?.targets) ? value.targets : [];
  const missing = Array.isArray(value?.missing) ? value.missing : [];
  return {
    featureAvailable: Boolean(value?.featureAvailable),
    targets: targets.filter((item) => item && item.roleId && item.iconKey).map((item) => ({
      roleId: String(item.roleId),
      roleName: String(item.roleName || 'Unknown role').slice(0, 100),
      iconKey: String(item.iconKey),
      iconFile: String(item.iconFile || ''),
      iconLabel: String(item.iconLabel || 'Custom icon').slice(0, 60),
      managed: Boolean(item.managed),
      editable: Boolean(item.editable),
      alreadyHasIcon: Boolean(item.alreadyHasIcon),
    })),
    missing: missing.map((item) => ({
      iconKey: String(item?.iconKey || ''),
      iconLabel: String(item?.iconLabel || 'Icon').slice(0, 60),
    })).filter((item) => item.iconKey),
  };
}

async function applyRoleIcons(guild, planned, report) {
  const { setting, setSetting } = require('./permissions');
  const plan = normaliseRoleIconPlan(planned);
  if (!plan.targets.length) {
    report.skipped.push('Custom role icons: none of the screenshot-mapped EREBUS roles were found; no role icons were changed.');
    return { uploaded: 0, skipped: 0, failed: 0 };
  }

  if (!Array.isArray(guild?.features) || !guild.features.includes('ROLE_ICONS')) {
    report.warnings.push('Custom role icons were not uploaded: this server does not currently have Discord custom role icons unlocked. Server Boost Level 2 (7 boosts) is required.');
    return { uploaded: 0, skipped: plan.targets.length, failed: 0 };
  }

  let botMember = guild.members?.me || null;
  if (!botMember && guild.members?.fetch && guild.client?.user?.id) {
    botMember = await guild.members.fetch(guild.client.user.id).catch(() => null);
  }
  if (!botMember?.permissions?.has?.('ManageRoles')) {
    report.warnings.push('Custom role icons were not uploaded: EREBUS needs the Manage Roles permission.');
    return { uploaded: 0, skipped: plan.targets.length, failed: 0 };
  }

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  for (const target of plan.targets) {
    const role = guild.roles.cache.get(target.roleId)
      || await guild.roles.fetch(target.roleId).catch(() => null);
    if (!role) {
      skipped += 1;
      report.skipped.push(`Role icon skipped: **${target.roleName}** no longer exists.`);
      continue;
    }

    const definition = definitionForRole(role);
    if (!definition || definition.key !== target.iconKey) {
      skipped += 1;
      report.skipped.push(`Role icon skipped: **${target.roleName}** changed since the preview; run /setup all again to remap it safely.`);
      continue;
    }
    if (role.managed) {
      skipped += 1;
      report.skipped.push(`Role icon skipped: **${role.name}** is managed by a Discord integration and cannot be edited by EREBUS.`);
      continue;
    }
    if (!role.editable) {
      skipped += 1;
      report.skipped.push(`Role icon skipped: **${role.name}** is above EREBUS in the role hierarchy or otherwise not editable. Move the EREBUS bot role above it and rerun /setup all.`);
      continue;
    }

    const iconPath = path.join(ROLE_ICON_DIRECTORY, definition.file);
    let image;
    try {
      const stat = fs.statSync(iconPath);
      if (stat.size > 256 * 1024) throw new Error('image exceeds Discord’s 256 KB role-icon limit');
      image = fs.readFileSync(iconPath);
    } catch (error) {
      failed += 1;
      report.warnings.push(`Could not load ${definition.label} for **${role.name}**: ${error.message}`);
      continue;
    }

    const settingKey = `roleIcons.applied.${role.id}`;
    const savedStamp = setting(guild.id, settingKey, null);
    const currentStamp = `${ROLE_ICON_VERSION}:${definition.key}:${role.icon || ''}`;
    if (savedStamp === currentStamp) {
      skipped += 1;
      report.skipped.push(`Role icon already current: **${role.name}**.`);
      continue;
    }

    try {
      const updated = await role.setIcon(image, 'EREBUS /setup all: apply the approved transparent white role icon');
      const iconHash = updated?.icon || role.icon || '';
      setSetting(guild.id, settingKey, `${ROLE_ICON_VERSION}:${definition.key}:${iconHash}`);
      uploaded += 1;
      report.applied.push(`Uploaded the ${definition.label} icon to **${role.name}**.`);
    } catch (error) {
      failed += 1;
      report.warnings.push(`Could not upload the icon for **${role.name}**: ${String(error?.message || error).slice(0, 220)}`);
    }
  }

  if (plan.missing.length) {
    report.skipped.push(`${plan.missing.length} icon mapping(s) were not used because the corresponding role names were not found on this server.`);
  }
  return { uploaded, skipped, failed };
}

module.exports = {
  ROLE_ICON_VERSION,
  ROLE_ICON_DEFINITIONS,
  ROLE_ICON_DIRECTORY,
  normalizeRoleName,
  definitionForRole,
  planRoleIconAssignments,
  normaliseRoleIconPlan,
  applyRoleIcons,
};
