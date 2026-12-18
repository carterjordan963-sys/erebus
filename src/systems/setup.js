'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('setup');

const crypto = require('node:crypto');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { db } = require('../db/connection');
const { setting, setSetting, clearSetting, staffRoles, archiveRoleIds, requireLevel, UserError } = require('../services/permissions');
const { filterStaffRoleIds, isRecognizedStaffRole } = require('../utils/rolePolicy');
const { snapshotOverwrite, parseSnapshot, sameSnapshot, toOverwriteOptions, overwriteKey, projectOverwrite } = require('../utils/overwriteSnapshots');
const panels = require('../services/panels');
const automod = require('./automod');
const security = require('./security');
const interactions = require('../core/interactions');
const ui = require('../services/components');
const logger = require('../core/logger');
const roleIcons = require('../services/roleIcons');
const channelAccess = require('../services/channelAccess');
const staffAccess = require('../services/staffAccess');

const PLAN_TTL_MS = 10 * 60_000;
const PANEL_RULES = {
  welcome: ['welcome', 'start-here'],
  rules: ['rules', 'server-rules', 'guidelines'],
  announcements: ['announcements', 'news'],
  purchase: ['purchases', 'orders', 'buying', 'how-to-buy', 'redeem-order'],
  clips: ['bot-clips', 'clips', 'highlights'],
  giveaways: ['giveaways', 'giveaway'],
  suggestions: ['suggestions', 'suggestion-box', 'ideas'],
  vouches: ['vouches', 'reviews', 'feedback'],
  support: ['tickets', 'open-ticket', 'support-panel', 'ticket-panel'],
  applications: ['applications', 'apply-here'],
  partnerships: ['partnerships', 'partners'],
  general: ['general', 'community-chat'],
  partyUp: ['party-up', 'looking-for-group', 'lfg'],
  applicationReview: ['application-review', 'staff-applications'],
  vouchReview: ['vouch-review', 'review-queue'],
  ticketTranscripts: ['ticket-transcripts', 'ticket-archive', 'transcripts'],
  staff: ['staff-center', 'staff', 'team-hub', 'mod-hub'],
};
const PUBLIC_CHANNEL_RULES = [
  ['welcome', ['welcome', 'start-here'], false, 'welcome'],
  ['rules', ['rules', 'server-rules', 'guidelines'], false, 'rules'],
  ['announcements', ['announcements', 'news', 'updates'], false, 'announcements'],
  ['partners', ['partners', 'partnership', 'partnerships'], false, 'partnerships'],
  ['giveaways', ['giveaways', 'giveaway'], false, 'giveaways'],
  ['purchases', ['purchase', 'purchases', 'orders', 'buying', 'how-to-buy', 'redeem-order'], false, 'purchase'],
  ['tickets', ['tickets', 'open-ticket', 'support-panel', 'ticket-panel'], false, 'support'],
  ['vouches', ['vouches', 'reviews', 'feedback'], false, 'vouches'],
  ['clips', ['bot-clips', 'clips', 'highlights'], false, 'clips'],
  ['applications', ['applications', 'apply-here'], false, 'applications'],
  ['suggestions', ['suggestions', 'suggestion-box', 'ideas'], false, 'suggestions'],
  ['general', ['general', 'community-chat'], true, 'general'],
  ['party-up', ['party-up', 'looking-for-group', 'lfg'], true, 'partyUp'],
];
const CORE_CHANNEL_SPECS = {
  welcome: { name: 'welcome', private: false },
  rules: { name: 'rules', private: false },
  announcements: { name: 'announcements', private: false },
  purchase: { name: 'purchases', private: false },
  clips: { name: 'clips', private: false },
  giveaways: { name: 'giveaways', private: false },
  suggestions: { name: 'suggestions', private: false },
  vouches: { name: 'vouches', private: false },
  support: { name: 'tickets', private: false },
  applications: { name: 'applications', private: false },
  partnerships: { name: 'partnerships', private: false },
  applicationReview: { name: 'application-review', private: true },
  vouchReview: { name: 'vouch-review', private: true },
  ticketTranscripts: { name: 'ticket-transcripts', private: true },
  staff: { name: 'staff-center', private: true },
};
const TICKET_TYPE_LABELS = {
  general: 'General support', purchase: 'Purchase support', order: 'Order issue',
  payment: 'Payment question', report: 'Member report', partnership: 'Partnership', other: 'Other support',
};
const PANEL_SYNC_TIMEOUT_MS = 15_000;

const STAFF_ONLY = /^(?:staff|admin|administration|moderator|mod|internal|operations|team-only|team-chat|staff-logs|mod-logs|admin-logs|bot-logs|server-logs|audit-log|ticket-transcripts|ticket-archive|vouch-review|review-queue|application-review|staff-applications)(?:-|$)/i;
const STAFF_CATEGORY = /^(?:staff|team|administration|admin|moderation|mod-team|operations|internal|security)(?:-|$)/i;
const PAYMENT_ONLY = /^(?:payment-management|payments-management|billing-team|payment-ops|order-management|orders-management)(?:-|$)/i;
const STAFF_EXCLUDE = /(?:junior|\bjr\b|trial|trainee|not[-\s]*trusted|ticket[-\s]*ping|customer|verified|booster|payment)/i;
const ADMIN_INCLUDE = /^(?:admin|administrator|administration)$/i;
const PAYMENT_INCLUDE = /^(?:payment-management|payment-team|payments|billing-team)$/i;
const RESTRICTED_STAFF = /(?:junior|\bjr\b|trial|trainee|not\s*trusted)/i;
// Only known role names are styled. Unknown custom roles are never renamed or recolored.
// Setup never applies role names or colors from example screenshots.
const ROLE_STYLES = [];
const BOT_ACCESS = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, EmbedLinks: true, AttachFiles: true };
const STAFF_ACCESS = { ViewChannel: true, SendMessages: true, SendMessagesInThreads: true, CreatePublicThreads: true, CreatePrivateThreads: true, UseApplicationCommands: true, ReadMessageHistory: true, EmbedLinks: true, AttachFiles: true };
const STAFF_READ_ONLY = { ViewChannel: true, ReadMessageHistory: true, UseApplicationCommands: true, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false };
const VOICE_STAFF_ACCESS = staffAccess.staffPolicy(true, true);

function normalise(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
function textChannel(channel) { return Boolean(channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)); }
function voiceChannel(channel) { return Boolean(channel && [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type)); }
function scoreChannel(channel, aliases) {
  const name = normalise(channel.name);
  return aliases.reduce((best, alias) => {
    const candidate = normalise(alias);
    if (name === candidate) return Math.max(best, 100);
    if (name.startsWith(`${candidate}-`) || name.endsWith(`-${candidate}`)) return Math.max(best, 80);
    if (name.includes(candidate)) return Math.max(best, 50);
    return best;
  }, 0);
}
function pickChannel(channels, aliases, used = new Set()) {
  return [...channels].filter((channel) => textChannel(channel) && !used.has(channel.id))
    .map((channel) => ({ channel, score: scoreChannel(channel, aliases) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.channel.position - b.channel.position)[0]?.channel || null;
}
function pickTicketCategory(guild) {
  const channels = [...guild.channels.cache.values()];
  return channels.filter((channel) => channel.type === ChannelType.GuildCategory).map((category) => {
    const name = normalise(category.name);
    const children = channels.filter((channel) => channel.parentId === category.id);
    let score = ['assistance', 'support', 'tickets', 'ticket', 'help'].includes(name) ? 60 : /assistance|support|ticket|help/.test(name) ? 30 : 0;
    if (children.some((channel) => /^(?:tickets?|open-ticket|support-panel)$/.test(normalise(channel.name)))) score += 35;
    if (children.some((channel) => /^(?:purchases?|orders|vouches?)$/.test(normalise(channel.name)))) score += 10;
    return { category, score };
  }).filter((row) => row.score > 0).sort((a, b) => b.score - a.score || a.category.position - b.category.position)[0]?.category || null;
}
function roleStyle(role, roles = []) {
  if (!role || role.managed || role.id === role.guild?.id) return null;
  const roleKey = normalise(role.name);
  const match = ROLE_STYLES.find(([pattern]) => pattern.test(roleKey));
  if (!match) return null;
  const [, name, color] = match;
  const collision = roles.some((other) => other.id !== role.id && other.name.toLowerCase() === name.toLowerCase());
  return { roleId: role.id, currentName: role.name, nextName: collision ? role.name : name, color, rename: !collision && role.name !== name, recolor: Number(role.color || 0) !== color, collision };
}
function detectMemberRole(guild) {
  const saved = setting(guild.id, 'roles.member', null);
  const valid = (role) => role && !role.managed && role.id !== guild.id && !role.permissions.has(PermissionFlagsBits.Administrator);
  const configured = saved ? guild.roles.cache.get(String(saved)) : null;
  if (valid(configured)) return configured;
  return [...guild.roles.cache.values()].map((role) => {
    const name = normalise(role.name);
    const score = name === 'member' ? 100 : name === 'verified' ? 80 : name.endsWith('-verified') ? 70 : name.includes('member') ? 50 : 0;
    return { role, score };
  }).filter(({ role, score }) => score && valid(role)).sort((a, b) => b.score - a.score || b.role.position - a.role.position)[0]?.role || null;
}
function detectRoleGroup(guild, settingKey, matcher, { memberRoleId = null, exclude = () => false } = {}) {
  const configured = setting(guild.id, settingKey, null);
  const valid = (role) => role && !role.managed && role.id !== guild.id && role.id !== String(memberRoleId || '') && !exclude(role);
  if (Array.isArray(configured)) {
    const rawIds = configured.map(String);
    const ids = [...new Set(rawIds.filter((id) => valid(guild.roles.cache.get(id))))];
    const missing = rawIds.filter((id) => !guild.roles.cache.has(id));
    const source = ids.length !== rawIds.length ? 'sanitized' : 'existing';
    return { ids, source, missing };
  }
  const ids = [...guild.roles.cache.values()].filter(valid).filter((role) => matcher.test(normalise(role.name)))
    .sort((a, b) => b.position - a.position).map((role) => role.id);
  return { ids, source: ids.length ? 'detected' : 'none', missing: [] };
}
function detectAdminRoles(guild, memberRoleId) {
  return detectRoleGroup(guild, 'admin.roles', ADMIN_INCLUDE, { memberRoleId });
}
function detectPaymentRoles(guild, memberRoleId) {
  // Payment-specific roles are not a built-in Erebus role. Existing roles are never inferred.
  return { ids: [], source: 'none', missing: [] };
}

function detectStaffRoles(guild, memberRoleId) {
  const configured = setting(guild.id, 'staff.roles', null);
  const rawExcluded = setting(guild.id, 'staff.roles.excluded', []);
  const excluded = new Set((Array.isArray(rawExcluded) ? rawExcluded : []).map(String));
  const locked = setting(guild.id, 'staff.roles.locked', false) === true;
  const valid = (role) => role && !role.managed && role.id !== guild.id
    && role.id !== String(memberRoleId || '') && !channelAccess.isInnerCircleRole(role) && !STAFF_EXCLUDE.test(role.name);
  const explicit = Array.isArray(configured) ? configured.map(String).filter((id) => !excluded.has(id) && valid(guild.roles.cache.get(id))) : [];
  const detected = [...guild.roles.cache.values()]
    .filter((role) => valid(role) && !excluded.has(String(role.id)) && isRecognizedStaffRole(role))
    .map((role) => role.id);
  const ids = [...new Set([...explicit, ...detected])];
  const missing = Array.isArray(configured) ? configured.map(String).filter((id) => !guild.roles.cache.has(id)) : [];
  const hasNewRecognized = detected.some((id) => !explicit.includes(id));
  // A locked list stays manually managed in storage, but named platform
  // team roles remain effective unless the administrator explicitly excludes
  // them with /config staff. This prevents a single configured role from
  // accidentally blocking the rest of the Support / Moderator / Staff team.
  const source = locked
    ? (hasNewRecognized ? 'recognized' : (missing.length ? 'sanitized' : (Array.isArray(configured) ? 'existing' : 'none')))
    : (hasNewRecognized ? 'detected' : (missing.length ? 'sanitized' : (Array.isArray(configured) ? 'existing' : 'none')));
  return { ids, source, missing };
}

// Plans are persisted between preview and apply. Normalise them at every public
// boundary so an older/malformed snapshot cannot crash a preview or mid-run.
function normaliseRoleGroup(group, legacyRows = null) {
  const legacyIds = Array.isArray(legacyRows)
    ? legacyRows.map((row) => row?.id).filter(Boolean).map(String)
    : [];
  const ids = Array.isArray(group?.ids) ? group.ids.filter(Boolean).map(String) : legacyIds;
  const allowedSources = new Set(['none', 'existing', 'detected', 'recognized', 'sanitized']);
  const source = allowedSources.has(group?.source) ? group.source : (ids.length ? 'detected' : 'none');
  return {
    ids: [...new Set(ids)],
    source,
    missing: Array.isArray(group?.missing) ? group.missing.filter(Boolean).map(String) : [],
  };
}

function normalisePlan(input) {
  if (!input || typeof input !== 'object' || !input.guildId) {
    throw new UserError('The saved setup plan is missing or invalid. Run `/setup all` to create a fresh review.');
  }
  const rawChanges = input.changes && typeof input.changes === 'object' ? input.changes : {};
  const changes = {
    ...rawChanges,
    channelBindings: Array.isArray(rawChanges.channelBindings) ? rawChanges.channelBindings : [],
    ticketCategories: Array.isArray(rawChanges.ticketCategories) ? rawChanges.ticketCategories : [],
    publicChannels: Array.isArray(rawChanges.publicChannels) ? rawChanges.publicChannels : [],
    staffDirectChannels: Array.isArray(rawChanges.staffDirectChannels) ? rawChanges.staffDirectChannels : [],
    routeMoves: Array.isArray(rawChanges.routeMoves) ? rawChanges.routeMoves : [],
    staffVisibleCategories: Array.isArray(rawChanges.staffVisibleCategories) ? rawChanges.staffVisibleCategories : [],
    voiceChannels: Array.isArray(rawChanges.voiceChannels) ? rawChanges.voiceChannels : [],
    privateChannels: Array.isArray(rawChanges.privateChannels) ? rawChanges.privateChannels : [],
    paymentChannels: Array.isArray(rawChanges.paymentChannels) ? rawChanges.paymentChannels : [],
    restrictedStaffRoles: Array.isArray(rawChanges.restrictedStaffRoles) ? rawChanges.restrictedStaffRoles : [],
    clientCategories: Array.isArray(rawChanges.clientCategories) ? rawChanges.clientCategories : [],
    missingDestinations: Array.isArray(rawChanges.missingDestinations) ? rawChanges.missingDestinations : [],
    createChannels: Array.isArray(rawChanges.createChannels) ? rawChanges.createChannels : [],
    autoModNeedsEnable: Boolean(rawChanges.autoModNeedsEnable),
  };
  return {
    ...input,
    channels: input.channels && typeof input.channels === 'object' ? input.channels : {},
    ticketCategories: input.ticketCategories && typeof input.ticketCategories === 'object' ? input.ticketCategories : {},
    staffRoles: normaliseRoleGroup(input.staffRoles),
    adminRoles: normaliseRoleGroup(input.adminRoles, rawChanges.adminRoles),
    paymentRoles: normaliseRoleGroup(input.paymentRoles, rawChanges.paymentRoles),
    roleIcons: roleIcons.normaliseRoleIconPlan(input.roleIcons),
    changes,
  };
}

function setupReportSnapshot(report) {
  return {
    applied: [...report.applied],
    warnings: [...report.warnings],
    skipped: [...report.skipped],
  };
}

function recordSetupEvent(runId, guildId, eventType, step, details = {}, { updateLastStep = true } = {}) {
  if (!runId) return;
  const now = Date.now();
  const payload = JSON.stringify(details || {});
  const lastError = eventType === 'failed' && details?.error ? String(details.error).slice(0, 2000) : null;
  db().prepare(`INSERT INTO setup_run_events (setup_run_id, guild_id, event_type, step, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`)
    .run(String(runId), String(guildId), String(eventType).slice(0, 40), String(step || '').slice(0, 300), payload, now);
  db().prepare(`UPDATE setup_runs
    SET last_step = CASE WHEN ? = 1 THEN ? ELSE last_step END,
        report_json = COALESCE(?, report_json),
        last_error = COALESCE(?, last_error)
    WHERE id = ?`)
    .run(updateLastStep ? 1 : 0, String(step || '').slice(0, 300), details?.report ? JSON.stringify(details.report) : null, lastError, String(runId));
}

function journalStep(runId, guildId, step, details = {}) {
  recordSetupEvent(runId, guildId, 'operation_started', step, details);
}

function createJournaledReport(runId, guildId) {
  const report = { applied: [], warnings: [], skipped: [] };
  for (const key of Object.keys(report)) {
    const list = report[key];
    Object.defineProperty(list, 'push', {
      configurable: true,
      value(...items) {
        const length = Array.prototype.push.apply(this, items);
        for (const item of items) {
          const snapshot = setupReportSnapshot(report);
          recordSetupEvent(runId, guildId, key, String(item), { entry: String(item), report: snapshot });
        }
        return length;
      },
    });
  }
  return report;
}

function channelSetting(guild, key, aliases, used) {
  const saved = setting(guild.id, `channels.${key}`, null)
    || (key === 'purchase' ? setting(guild.id, 'channels.purchases', null) : null);
  const configured = saved ? guild.channels.cache.get(String(saved)) : null;
  if (textChannel(configured)) { used.add(configured.id); return { id: configured.id, name: configured.name, changed: false }; }
  const candidates = key === 'support'
    ? [...guild.channels.cache.values()].filter((channel) => {
      const parent = channel.parentId ? guild.channels.cache.get(String(channel.parentId)) : null;
      return !(parent?.type === ChannelType.GuildCategory && normalise(parent.name).startsWith('tickets-'));
    })
    : guild.channels.cache.values();
  const match = pickChannel(candidates, aliases, used);
  if (!match) return null;
  used.add(match.id);
  return { id: match.id, name: match.name, changed: true };
}

function buildPlan(guild) {
  const used = new Set();
  const channels = {};
  for (const [key, aliases] of Object.entries(PANEL_RULES)) {
    const found = channelSetting(guild, key, aliases, used);
    if (found) channels[key] = found;
  }
  const savedCategoryId = setting(guild.id, 'channels.ticketCategory', null);
  const savedCategory = savedCategoryId ? guild.channels.cache.get(String(savedCategoryId)) : null;
  const category = savedCategory?.type === ChannelType.GuildCategory ? savedCategory : null;
  const ticketCategoryNames = { general: 'TICKETS • GENERAL', purchase: 'TICKETS • PURCHASE', order: 'TICKETS • ORDER', payment: 'TICKETS • PAYMENT', report: 'TICKETS • REPORT', partnership: 'TICKETS • PARTNERSHIP', other: 'TICKETS • OTHER' };
  const claimedTicketCategoryIds = new Set();
  const ticketCategoryPlan = {};
  const savedRouteIds = Object.keys(ticketCategoryNames).map((key) => setting(guild.id, `ticket.categories.${key}`, null)).filter(Boolean).map(String);
  const savedRouteUseCount = new Map();
  for (const id of savedRouteIds) savedRouteUseCount.set(id, (savedRouteUseCount.get(id) || 0) + 1);
  for (const [key, name] of Object.entries(ticketCategoryNames)) {
    const savedId = setting(guild.id, `ticket.categories.${key}`, null);
    const saved = savedId && savedRouteUseCount.get(String(savedId)) === 1 ? guild.channels.cache.get(String(savedId)) : null;
    const savedName = saved ? normalise(saved.name) : '';
    const savedBelongsToAnotherType = Object.entries(ticketCategoryNames).some(([otherKey, otherName]) =>
      otherKey !== key && savedName === normalise(otherName),
    );
    const validSaved = saved?.type === ChannelType.GuildCategory
      && !savedBelongsToAnotherType
      && !claimedTicketCategoryIds.has(saved.id) ? saved : null;
    const existing = validSaved || [...guild.channels.cache.values()].find((channel) =>
      channel.type === ChannelType.GuildCategory
      && !claimedTicketCategoryIds.has(channel.id)
      && normalise(channel.name) === normalise(name),
    );
    if (existing) claimedTicketCategoryIds.add(existing.id);
    ticketCategoryPlan[key] = existing
      ? { id: existing.id, name: existing.name, create: false }
      : { id: null, name, create: true };
  }
  const member = detectMemberRole(guild);
  const staff = detectStaffRoles(guild, member?.id || null);
  const admins = detectAdminRoles(guild, member?.id || null);
  const payment = detectPaymentRoles(guild, member?.id || null);
  const roles = [...guild.roles.cache.values()];
  const styles = roles.map((role) => roleStyle(role, roles)).filter((item) => item && (item.rename || item.recolor));
  const customRoleIcons = roleIcons.planRoleIconAssignments(guild);
  const logSaved = setting(guild.id, 'logging.default', null);
  const savedLog = logSaved ? guild.channels.cache.get(String(logSaved)) : null;
  const logChannel = textChannel(savedLog) ? savedLog : pickChannel(guild.channels.cache.values(), ['staff-logs', 'server-logs', 'bot-logs', 'mod-logs', 'audit-log', 'logs']);
  const access = staffAccess.scope(guild);
  const staffDirectChannels = access.channels.filter(({ channel, thread }) => channel.type !== ChannelType.GuildCategory && !thread)
    .map(({ channel, policy }) => ({ channelId: channel.id, channelName: channel.name, policy }));
  const publicChannels = [];
  for (const [kind, aliases, sendMessages, panelKey] of PUBLIC_CHANNEL_RULES) {
    // Respect an existing saved or newly detected panel binding even when the
    // owner chose a custom channel name that does not match our suggestions.
    const bound = panelKey ? channels[panelKey] : null;
    const mappedId = access.bindings[panelKey];
    const configured = mappedId ? guild.channels.cache.get(String(mappedId)) : (bound ? guild.channels.cache.get(String(bound.id)) : null);
    const candidates = panelKey === 'support'
      ? [...guild.channels.cache.values()].filter((candidate) => {
        const parent = candidate.parentId ? guild.channels.cache.get(String(candidate.parentId)) : null;
        return !(parent?.type === ChannelType.GuildCategory && normalise(parent.name).startsWith('tickets-'));
      })
      : guild.channels.cache.values();
    const channel = textChannel(configured) ? configured : pickChannel(candidates, aliases);
    if (channel && !publicChannels.some((row) => row.channelId === channel.id)) {
      publicChannels.push({ kind, channelId: channel.id, channelName: channel.name, sendMessages });
    }
  }
  const configuredPrivatePanelIds = new Set([
    channels.staff?.id,
    channels.applicationReview?.id,
    channels.vouchReview?.id,
    channels.ticketTranscripts?.id,
  ].filter(Boolean).map(String));
  const privateChannels = [...guild.channels.cache.values()].filter((channel) => textChannel(channel) && (
    STAFF_ONLY.test(normalise(channel.name))
    || STAFF_CATEGORY.test(normalise(guild.channels.cache.get(channel.parentId)?.name))
    || configuredPrivatePanelIds.has(String(channel.id))
    || (logChannel && channel.id === logChannel.id)
  )).map((channel) => ({ channelId: channel.id, channelName: channel.name }));
  const privateChannelIds = new Set(privateChannels.map((item) => item.channelId));
  for (let index = publicChannels.length - 1; index >= 0; index -= 1) {
    if (privateChannelIds.has(publicChannels[index].channelId)) publicChannels.splice(index, 1);
  }
  // Staff can read the whole Main and Assistance/Support category trees.
  // Category defaults are read-only; channel-specific General/Party Up and
  // voice-chat policies below add the narrowly scoped write permissions.
  const staffVisibleCategories = ['main', 'support'].map((scope) => ({
    scope, channel: guild.channels.cache.get(access.bindings[scope]),
  })).filter(({ channel }) => channel).map(({ scope, channel }) => ({ channelId: channel.id, channelName: channel.name, scope }));
  const paymentChannels = [...guild.channels.cache.values()].filter((channel) => textChannel(channel) && (
    PAYMENT_ONLY.test(normalise(channel.name))
    || PAYMENT_ONLY.test(normalise(guild.channels.cache.get(channel.parentId)?.name))
  ) && !privateChannels.some((item) => item.channelId === channel.id))
    .map((channel) => ({ channelId: channel.id, channelName: channel.name }));
  // Staff can use the text chat attached to every ordinary community voice/stage
  // room, including rooms under a separately named Voice category. Clearly
  // private staff/mod/admin/security voice rooms remain excluded.
  const voiceChannels = access.channels.filter(({ voice }) => voice)
    .map(({ channel }) => ({ channelId: channel.id, channelName: channel.name }));
  const restrictedStaffRoles = roles.filter((role) => role.id !== guild.id && !role.managed && RESTRICTED_STAFF.test(role.name))
    .map((role) => ({ id: role.id, name: role.name }));
  const clientCategories = [...guild.channels.cache.values()].filter((channel) => channel.type === ChannelType.GuildCategory && /^(?:clients?|customers?|customer-area)$/.test(normalise(channel.name)))
    .map((category) => ({ id: category.id, name: category.name }));
  const missingDestinations = Object.keys(PANEL_RULES).filter((key) => !channels[key] && !['applicationReview', 'vouchReview', 'ticketTranscripts'].includes(key));
  // Provision missing first-party system destinations after explicit approval.
  // Existing channels are always reused; ordinary chat channels and all roles
  // remain untouched. This also ensures vouches have a real public destination.
  const createChannels = Object.entries(CORE_CHANNEL_SPECS)
    .filter(([key]) => !channels[key])
    .map(([key, spec]) => ({ key, ...spec }));
  if (!logChannel) createChannels.push({ key: 'logs', name: 'erebus-logs', private: true });
  const autoModRow = db().prepare('SELECT enabled FROM automod_config WHERE guild_id = ?').get(guild.id);
  const savedMember = setting(guild.id, 'roles.member', null);
  const savedStaff = setting(guild.id, 'staff.roles', null);
  const savedAdmins = setting(guild.id, 'admin.roles', null);
  const routeMoves = db().prepare(`SELECT id, channel_id, category FROM tickets WHERE guild_id = ? AND status = 'open'`).all(guild.id)
    .map((ticket) => {
      const channel = guild.channels.cache.get(String(ticket.channel_id));
      const target = ticketCategoryPlan[ticket.category];
      if (!textChannel(channel) || !target || channel.parentId === target.id) return null;
      return { ...ticket, fromParentId: channel.parentId, targetParentId: target.id, targetName: target.name };
    }).filter(Boolean);
  return {
    guildId: guild.id,
    guildName: guild.name,
    channels,
    staffChatId: access.bindings.staffChat || null,
    ticketCategory: category ? { id: category.id, name: category.name } : null,
    ticketCategories: ticketCategoryPlan,
    memberRole: member ? { id: member.id, name: member.name } : null,
    staffRoles: staff,
    adminRoles: admins,
    paymentRoles: payment,
    roleIcons: customRoleIcons,
    logChannel: logChannel ? { id: logChannel.id, name: logChannel.name } : null,
    changes: {
      channelBindings: Object.entries(channels).filter(([, row]) => row.changed).map(([key, row]) => ({ key, ...row })),
      ticketCategory: category && (!savedCategory || savedCategory.id !== savedCategoryId) ? { id: category.id, name: category.name } : null,
      ticketCategories: Object.entries(ticketCategoryPlan).map(([key, item]) => ({ key, ...item })),
      memberRole: member && String(savedMember || '') !== member.id ? { id: member.id, name: member.name } : null,
      staffRoles: ['detected', 'sanitized'].includes(staff.source) && staff.ids.length
        ? staff.ids.map((id) => ({ id, name: guild.roles.cache.get(id)?.name || 'Unknown role' })) : (staff.source === 'sanitized' ? [] : null),
      adminRoles: ['detected', 'sanitized'].includes(admins.source) ? admins.ids.map((id) => ({ id, name: guild.roles.cache.get(id)?.name || 'Unknown role' })) : null,
      paymentRoles: ['detected', 'sanitized'].includes(payment.source) ? payment.ids.map((id) => ({ id, name: guild.roles.cache.get(id)?.name || 'Unknown role' })) : null,
      defaultLog: logChannel && (!savedLog || savedLog.id !== logSaved) ? { id: logChannel.id, name: logChannel.name } : null,
      roleStyles: styles,
      publicChannels,
      staffDirectChannels,
      routeMoves,
      staffVisibleCategories,
      voiceChannels,
      privateChannels,
      paymentChannels,
      restrictedStaffRoles,
      clientCategories,
      missingDestinations,
      createChannels,
      autoModNeedsEnable: !autoModRow,
    },
    policy: { createRoles: false, deleteRoles: false, createCoreSystemChannels: true, createOrdinaryChatChannels: false, deleteOrdinaryChannels: false, createTicketCategories: true, createTicketEntryChannels: false, createSinglePublicTicketPanel: true, ticketCategoriesStaffOnly: true, createStaffCenter: true, createPrivateTranscriptChannel: true, createPrivateVouchReviewChannel: true, retainObsoleteTicketCategories: true, renameChannels: false, changeChannelRolePermissions: true, changeGlobalRolePermissions: false, changeRolePositions: false, applyCustomRoleIcons: true },
  };
}

function savePlan(guildId, actorId, plan) {
  const id = crypto.randomUUID();
  const now = Date.now();
  db().prepare("DELETE FROM setup_runs WHERE status IN ('planned', 'expired') AND expires_at < ?").run(now);
  db().prepare(`INSERT INTO setup_runs (id, guild_id, actor_id, plan, status, created_at, expires_at)
    VALUES (?, ?, ?, ?, 'planned', ?, ?)`)
    .run(id, guildId, actorId, JSON.stringify(plan), now, now + PLAN_TTL_MS);
  recordSetupEvent(id, guildId, 'preview_created', 'Setup preview saved', { actorId });
  return id;
}
function loadPlan(id) { return db().prepare('SELECT * FROM setup_runs WHERE id = ?').get(String(id)); }
function markPlan(id, status, error = null) {
  db().prepare('UPDATE setup_runs SET status = ?, applied_at = ?, last_error = COALESCE(?, last_error) WHERE id = ?')
    .run(status, Date.now(), error ? String(error).slice(0, 2000) : null, String(id));
  const row = loadPlan(id);
  if (row) recordSetupEvent(id, row.guild_id, status, `Setup ${status}`, error ? { error: String(error).slice(0, 2000) } : {}, { updateLastStep: false });
}
function claimPlan(id, guildId, actorId) {
  const result = db().prepare("UPDATE setup_runs SET status = 'applying', last_error = NULL WHERE id = ? AND guild_id = ? AND actor_id = ? AND status = 'planned' AND expires_at >= ?")
    .run(String(id), String(guildId), String(actorId), Date.now());
  return Number(result.changes || 0) === 1;
}

function auditRuns(guildId, limit = 1) {
  const take = Math.max(1, Math.min(5, Number(limit) || 1));
  const rows = db().prepare('SELECT id, guild_id, actor_id, status, created_at, applied_at, expires_at, last_step, report_json, last_error FROM setup_runs WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(String(guildId), take);
  return rows.map((row) => ({
    ...row,
    report: (() => { try { return row.report_json ? JSON.parse(row.report_json) : null; } catch { return null; } })(),
    events: db().prepare('SELECT event_type, step, details_json, created_at FROM setup_run_events WHERE setup_run_id = ? ORDER BY id DESC LIMIT 15').all(row.id).reverse().map((event) => ({
      ...event,
      details: (() => { try { return event.details_json ? JSON.parse(event.details_json) : {}; } catch { return {}; } })(),
    })),
  }));
}

function compactRoleMentions(ids, limit = 10) {
  const list = Array.isArray(ids) ? ids.filter(Boolean).map(String) : [];
  if (!list.length) return 'Not configured';
  const shown = list.slice(0, limit).map((id) => `<@&${id}>`);
  const remainder = list.length - shown.length;
  return `${shown.join(', ')}${remainder > 0 ? `, +${remainder} more` : ''}`;
}

function planSummary(input) {
  const plan = normalisePlan(input);
  const changes = plan.changes;
  const iconPlan = roleIcons.normaliseRoleIconPlan(plan.roleIcons);
  return [
    `**Existing destinations:** ${Object.keys(plan.channels).length} matched`,
    `**Ticket routing:** One public selector in ${plan.channels.support ? `<#${plan.channels.support.id}>` : '#tickets'} routes into ${Object.values(plan.ticketCategories || {}).length} staff-only categories`,
    `**Category visibility:** Only configured Staff, Support, Moderator and Admin roles can see ticket queues; members see only their own ticket channels`,
    `**Transcript archive:** ${plan.channels.ticketTranscripts ? 'Existing channel matched; setup will secure it' : 'A private #ticket-transcripts channel will be created'}`,
    `**System destinations:** ${changes.createChannels.length} missing EREBUS destinations will be provisioned, including the private staff center when missing`,
    `**Automatic Member role:** ${String(plan.memberRole?.name || 'Not identified').slice(0, 100)}`,
    `**Bot administrators:** ${compactRoleMentions(plan.adminRoles.ids)}`,
    `**Trusted staff:** ${compactRoleMentions(plan.staffRoles.ids)}`,
    `**Payment-specific role:** None. Purchase-area access follows configured trusted staff.`,
    `**Voice rooms:** ${plan.changes.voiceChannels.length} matched`,
    `**Logging:** ${String(plan.logChannel?.name || 'No existing log channel found').slice(0, 100)}`,
    `**Role appearance:** ${iconPlan.targets.length} custom role icon matches; role names, colors and permissions stay unchanged`,
    `**Access rules:** ${changes.publicChannels.length} public text · ${(changes.staffVisibleCategories || []).length} Main/Support categories · ${changes.voiceChannels.length} voice · ${changes.privateChannels.length} staff channels`,
    `**Auto moderation:** ${changes.autoModNeedsEnable ? 'Safe defaults will be initialized' : 'Existing configuration stays unchanged'}`,
  ].join('\n');
}
function previewMessages(input, runId) {
  const plan = normalisePlan(input);
  const iconPlan = roleIcons.normaliseRoleIconPlan(plan.roleIcons);
  const channelLines = plan.changes.channelBindings.slice(0, 14).map((item) => `• **${String(item.key).slice(0, 80)}** → <#${item.id}>`).join('\n') || '• Existing channel bindings will be kept.';
  const iconReady = iconPlan.targets.filter((item) => !item.managed && item.editable).length;
  const iconSkipped = iconPlan.targets.length - iconReady;
  const iconAssignments = iconPlan.targets.slice(0, 10).map((item) => `• **${String(item.roleName).slice(0, 70)}** → ${item.iconLabel}${item.managed ? ' · Discord-managed; cannot edit' : (!item.editable ? ' · check bot Manage Roles permission / role hierarchy' : (item.alreadyHasIcon ? ' · replaces current icon' : ''))}`).join('\n');
  const iconRemainder = iconPlan.targets.length > 10 ? `\n• +${iconPlan.targets.length - 10} more matched role(s)` : '';
  const iconMissing = iconPlan.missing.length ? `\n• ${iconPlan.missing.length} other icon mapping(s) have no matching role name on this server.` : '';
  const featureLine = iconPlan.featureAvailable ? 'Custom role icons are unlocked on this server.' : 'Discord role icons require Server Boost Level 2 (7 boosts).';
  const roleLines = [
    '• Role names, colors, permissions and hierarchy will not be changed.',
    `• ${iconReady} editable icon assignment(s) matched; ${iconSkipped} matched role(s) may be skipped because of integration ownership or bot hierarchy.`,
    `• ${featureLine}`,
    iconAssignments || '• No matching screenshot roles were found.',
    iconRemainder,
    iconMissing,
  ].filter(Boolean).join('\n');
  const publicLines = plan.changes.publicChannels.slice(0, 14).map((item) => `• <#${item.channelId}> · Member ${item.sendMessages ? 'view + chat' : 'view only'}; staff ${item.sendMessages ? 'view + chat' : 'view only'}`).join('\n') || '• No recognized public channels were found.';
  const staffCategoryLines = (plan.changes.staffVisibleCategories || []).map((item) => `• <#${item.channelId}> · Staff view; posting only in approved chat/ticket channels`).join('\n') || '• No Main/Assistance categories detected by name.';
  const privateLines = plan.changes.privateChannels.slice(0, 10).map((item) => `• <#${item.channelId}>`).join('\n') || '• No staff-only channels were identified.';
  const voiceLines = plan.changes.voiceChannels.slice(0, 10).map((item) => `• <#${item.channelId}> · Member view + connect; staff view + connect`).join('\n') || '• No known community voice rooms were identified.';
  const paymentLines = plan.changes.paymentChannels.slice(0, 10).map((item) => `• <#${item.channelId}> · trusted staff only`).join('\n') || '• No private payment channels were identified.';
  const missingLines = plan.changes.missingDestinations.slice(0, 10).map((key) => `• **${String(key).slice(0, 80)}** · no matching existing channel`).join('\n') || '• All recognized destinations were found.';
  const createLimit = 8;
  const createLines = plan.changes.createChannels.slice(0, createLimit).map((item) => `• **#${String(item.name).slice(0, 90)}** · ${item.private ? 'private staff-only system channel' : 'public read-only system destination'}`).join('\n')
    + (plan.changes.createChannels.length > createLimit ? `\n• +${plan.changes.createChannels.length - createLimit} more system destinations` : '')
    || '• All core system destinations already exist.';
  const categoryEntries = Object.entries(plan.ticketCategories || {}).slice(0, 10);
  const categoryLines = categoryEntries.map(([key, item]) => `• ${String(key).slice(0, 60)}: **${String(item?.name || 'Unnamed category').slice(0, 90)}**${item?.create ? ' · will be created' : ' · existing category'}`).join('\n') || '• No ticket categories were identified.';
  const clientCategories = plan.changes.clientCategories.slice(0, 10);
  const clientLine = plan.changes.clientCategories.length
    ? `Customer area kept unchanged: ${clientCategories.map((item) => `**${String(item.name).slice(0, 90)}**`).join(', ')}${plan.changes.clientCategories.length > clientCategories.length ? ` and ${plan.changes.clientCategories.length - clientCategories.length} more` : ''}. This avoids giving every Customer-role member access to other customers' private channels.`
    : 'No client/customer category was identified.';
  const adminRoleLines = plan.adminRoles.ids.slice(0, 12).map((id) => `• <@&${id}>`).join('\n') || '• Not configured; server administrators can still use admin-only commands.';
  const common = {
    eyebrow: 'EREBUS / SERVER SETUP',
    description: 'This plan reuses your current server structure. Nothing changes until you press Apply setup.',
    footer: 'PREVIEW ONLY · EXPIRES IN 10 MINUTES',
    accent: ui.COLORS.silver,
  };
  const cards = [
    ui.card({
      ...common,
      title: 'Review the server plan · 1/4',
      sections: [
        { title: 'OVERVIEW', body: planSummary(plan) },
        { title: 'CHANNEL ROUTING', body: channelLines },
        { title: 'ROLE ICONS & ROLE SAFETY', body: roleLines },
      ],
    }),
    ui.card({
      ...common,
      title: 'Ticket structure & archives · 2/4',
      sections: [
        { title: 'TICKET CATEGORIES', body: categoryLines },
        { title: 'MISSING SYSTEM DESTINATIONS', body: createLines },
        ...(plan.changes.routeMoves?.length ? [{ title: 'Ticket route repairs', body: `${plan.changes.routeMoves.length} open tickets are listed in the attached plan with their current and proposed locations.` }] : []),
        { title: 'ONE PUBLIC TICKET PANEL', body: `Members use the existing ${plan.channels.support ? `<#${plan.channels.support.id}>` : '#tickets'} panel and choose a ticket type once. EREBUS creates the private ticket channel inside the matching staff-only category. No public #open-ticket channels or category panels will be created.` },
      ],
    }),
    ui.card({
      ...common,
      title: 'Community access · 3/4',
      sections: [
        { title: 'PUBLIC TEXT CHANNELS', body: publicLines },
        { title: 'COMMUNITY VOICE ROOMS', body: voiceLines },
        { title: 'CUSTOMER CATEGORY SAFETY', body: clientLine },
      ],
    }),
    ui.card({
      ...common,
      title: 'Private access & safeguards · 4/4',
      sections: [
        { title: 'STAFF-ONLY CHANNELS', body: privateLines },
        { title: 'PRIVATE PAYMENT CHANNELS', body: paymentLines },
        { title: 'EREBUS ADMIN ROLES', body: adminRoleLines },
        { title: 'NOT FOUND & SAFETY BOUNDARIES', body: `${missingLines}\n\n**Staff access policy**\nStaff roles can view Main and Assistance/Support categories, all ticket queues, and the designated staff chat. They can post in General, Party Up, voice-channel chat, all ticket channels, and staff chat. Other public panels remain read-only. Access is assigned to roles, not individual users, so newly assigning Erebus | Support automatically grants the same access.\n\n**Detected Main/Support categories**\n${staffCategoryLines}\n\n**What setup is allowed to change**\nOnly missing core EREBUS destinations, per-type staff-only ticket categories, a private staff center and private support archives may be created after you press Apply. The existing public ticket panel is the single member entry point. Existing channels are reused; no roles are created, deleted, renamed or recolored. Only the explicitly listed custom role icon fields are uploaded; ordinary general/party-up chat channels are not created. Channel and ticket-category role permission overwrites are reconciled for Member, trusted staff, administrators, restricted roles and the bot. Global role permissions are never elevated. Overwrites that EREBUS tracked from an earlier run are restored only when they still match EREBUS’s last applied state; manual changes are preserved. Existing AutoMod, security, log and custom settings are retained.` },
      ],
      controls: [ui.actionRow(ui.button(interactions.cid('setup', 'apply', runId), 'Apply setup', 1), ui.button(interactions.cid('setup', 'cancel', runId), 'Cancel', 2))],
    }),
  ];
  // Discord enforces a 4,000-character displayable-text limit across the entire
  // message, not per container. Send each card as its own ephemeral message so
  // the four-card preview can never aggregate past that per-message limit.
  return cards.map((component) => {
    const payload = ui.message([component], { ephemeral: true });
    const textLength = payload.components.reduce((total, entry) => {
      const raw = typeof entry?.toJSON === 'function' ? entry.toJSON() : entry;
      return total + (Array.isArray(raw?.components)
        ? raw.components.reduce((sum, child) => sum + (child?.type === 10 ? String(child.content || '').length : 0), 0)
        : (raw?.type === 10 ? String(raw.content || '').length : 0));
    }, 0);
    if (textLength > 3800) throw new RangeError(`A setup preview card contains ${textLength} displayable characters; the safety ceiling is 3,800.`);
    return payload;
  });
}
function trackedRoleOverwriteIds(guild, channel) {
  return db().prepare(`SELECT target_id FROM setup_managed_overwrites WHERE guild_id = ? AND channel_id = ?`)
    .all(guild.id, channel.id)
    .map((row) => String(row.target_id))
    .filter((id) => guild.roles.cache.has(id));
}

function conflictingRoleOverwriteIds(guild, channel, permissionBits, exemptIds = []) {
  const exempt = new Set([guild.id, ...exemptIds.filter(Boolean).map(String)]);
  const ids = new Set();
  for (const overwrite of channel.permissionOverwrites.cache.values()) {
    const id = String(overwrite.id);
    if (!guild.roles.cache.has(id) || exempt.has(id)) continue;
    if (permissionBits.some((permission) => overwrite.allow?.has?.(permission))) ids.add(id);
  }
  // Keep EREBUS-managed deny overwrites in the active reconciliation set even
  // after the deny itself removes the original conflicting allow. This makes
  // every run idempotent and allows a moved/retired policy to restore baseline.
  for (const id of trackedRoleOverwriteIds(guild, channel)) {
    if (!exempt.has(id)) ids.add(id);
  }
  return [...ids];
}

function desiredPermissionTargets(guild, plan) {
  const desired = new Set();
  const everyoneId = guild.roles.everyone.id;
  const botId = guild.members.me?.id;
  const memberId = plan.memberRole?.id;
  const archiveIds = [...new Set([...archiveRoleIds(guild.id), ...(plan.adminRoles?.ids || [])])];
  const staffIds = [...new Set([...(plan.staffRoles?.ids || []), ...(plan.adminRoles?.ids || [])])].filter((id) => {
    const role = guild.roles.cache.get(String(id));
    return role && !role.managed && role.id !== guild.id && String(id) !== String(memberId || '');
  });
  const innerCircleIds = [...guild.roles.cache.values()].filter(channelAccess.isInnerCircleRole).map((role) => String(role.id));
  const paymentIds = (plan.paymentRoles?.ids || []).filter((id) => guild.roles.cache.has(String(id))
    && !staffIds.includes(String(id)) && String(id) !== String(memberId || ''));
  const restrictedIds = (plan.changes.restrictedStaffRoles || []).map((role) => String(role.id))
    .filter((id) => guild.roles.cache.has(id) && !staffIds.includes(id));
  const add = (channelId, targetId) => {
    if (channelId && targetId) desired.add(overwriteKey(channelId, targetId));
  };
  for (const item of plan.changes.publicChannels || []) {
    const channel = guild.channels.cache.get(String(item.channelId));
    if (!textChannel(channel)) continue;
    add(channel.id, everyoneId);
    add(channel.id, memberId);
    staffIds.forEach((id) => add(channel.id, id));
    if (item.kind === 'purchases') paymentIds.forEach((id) => add(channel.id, id));
    if (!item.sendMessages) {
      const exempt = [...staffIds, memberId, botId];
      conflictingRoleOverwriteIds(guild, channel, [
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.SendMessagesInThreads,
        PermissionFlagsBits.CreatePublicThreads,
        PermissionFlagsBits.CreatePrivateThreads,
      ], exempt).forEach((id) => add(channel.id, id));
    }
    add(channel.id, botId);
  }
  for (const item of plan.changes.staffVisibleCategories || []) {
    const category = guild.channels.cache.get(String(item.channelId));
    if (category?.type !== ChannelType.GuildCategory) continue;
    staffIds.forEach((id) => add(category.id, id));
  }
  for (const item of plan.changes.staffDirectChannels || []) staffIds.forEach((id) => add(item.channelId, id));
  for (const item of plan.changes.privateChannels || []) {
    const channel = guild.channels.cache.get(String(item.channelId));
    if (!textChannel(channel)) continue;
    add(channel.id, everyoneId);
    add(channel.id, memberId);
    restrictedIds.forEach((id) => add(channel.id, id));
    staffIds.forEach((id) => add(channel.id, id));
    const dedicated = channelAccess.isTranscriptArchive(channel) || String(channel.id) === String(plan.channels?.ticketTranscripts?.id)
      ? archiveIds : [];
    dedicated.forEach((id) => add(channel.id, id));
    conflictingRoleOverwriteIds(guild, channel, [PermissionFlagsBits.ViewChannel], [...staffIds, ...dedicated, memberId, botId])
      .forEach((id) => add(channel.id, id));
    add(channel.id, botId);
  }
  for (const item of plan.changes.paymentChannels || []) {
    const channel = guild.channels.cache.get(String(item.channelId));
    if (!textChannel(channel)) continue;
    add(channel.id, everyoneId);
    add(channel.id, memberId);
    restrictedIds.forEach((id) => add(channel.id, id));
    staffIds.forEach((id) => add(channel.id, id));
    paymentIds.forEach((id) => add(channel.id, id));
    conflictingRoleOverwriteIds(guild, channel, [PermissionFlagsBits.ViewChannel], [...staffIds, ...paymentIds, memberId, botId])
      .forEach((id) => add(channel.id, id));
    add(channel.id, botId);
  }
  for (const item of plan.changes.voiceChannels || []) {
    const channel = guild.channels.cache.get(String(item.channelId));
    if (!voiceChannel(channel)) continue;
    add(channel.id, everyoneId);
    add(channel.id, memberId);
    staffIds.forEach((id) => add(channel.id, id));
    add(channel.id, botId);
  }
  const activeTickets = db().prepare(`SELECT channel_id FROM tickets WHERE guild_id = ? AND status IN ('open','closing')`).all(guild.id);
  for (const ticket of activeTickets) {
    const channel = guild.channels.cache.get(String(ticket.channel_id));
    if (channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
      staffIds.forEach((id) => add(channel.id, id));
    }
  }
  for (const item of Object.values(plan.ticketCategories || {})) {
    const category = guild.channels.cache.get(String(item?.id || ''));
    if (category?.type !== ChannelType.GuildCategory) continue;
    add(category.id, everyoneId);
    add(category.id, memberId);
    staffIds.forEach((id) => add(category.id, id));
    innerCircleIds.forEach((id) => add(category.id, id));
    add(category.id, botId);
    conflictingRoleOverwriteIds(guild, category, [...innerCircleIds, ...staffIds, memberId, botId])
      .forEach((id) => add(category.id, id));
  }
  return desired;
}

async function applyManagedOverwrite(guild, channel, targetId, permissions, reason) {
  const database = db();
  const current = snapshotOverwrite(channel.permissionOverwrites.cache.get(String(targetId)));
  const previous = database.prepare(`SELECT original_state, managed_state FROM setup_managed_overwrites
    WHERE guild_id = ? AND channel_id = ? AND target_id = ?`).get(guild.id, channel.id, String(targetId));

  if (previous?.managed_state && !sameSnapshot(current, previous.managed_state)) {
    // A manual edit since the previous setup is intentional until the owner
    // reviews it. Do not overwrite it just because /setup all is run again.
    return { applied: false, reason: 'manual-change' };
  }
  if (previous && !previous.managed_state) {
    // If no Discord mutation occurred, the original snapshot is still current
    // and it is safe to resume. Otherwise the prior request may have partly
    // applied or an administrator may have edited it; preserve that uncertainty.
    const original = parseSnapshot(previous.original_state);
    if (!original || !sameSnapshot(current, original)) {
      return { applied: false, reason: 'incomplete-history' };
    }
  }
  const managed = projectOverwrite(current, permissions, PermissionFlagsBits);
  if (sameSnapshot(current, managed)) return { applied: true };
  if (!previous) {
    database.prepare(`INSERT INTO setup_managed_overwrites
      (guild_id, channel_id, target_id, original_state, managed_state, updated_at)
      VALUES (?, ?, ?, ?, NULL, ?)`)
      .run(guild.id, channel.id, String(targetId), JSON.stringify(current), Date.now());
  }

  await channel.permissionOverwrites.edit(String(targetId), permissions, { reason });
  database.prepare(`UPDATE setup_managed_overwrites SET managed_state = ?, updated_at = ?
    WHERE guild_id = ? AND channel_id = ? AND target_id = ?`)
    .run(JSON.stringify(managed), Date.now(), guild.id, channel.id, String(targetId));
  return { applied: true };
}

async function restoreStaleManagedOverwrites(guild, desired, report, { runId = null } = {}) {
  const rows = db().prepare(`SELECT channel_id, target_id, original_state, managed_state
    FROM setup_managed_overwrites WHERE guild_id = ?`).all(guild.id);
  for (const row of rows) {
    if (desired.has(overwriteKey(row.channel_id, row.target_id))) continue;
    const channel = guild.channels.cache.get(String(row.channel_id));
    const targetId = String(row.target_id);
    // Member-specific records are managed by channelAccess and must not be
    // mistaken for obsolete role overwrites during setup reconciliation.
    if (!guild.roles.cache.has(targetId)) continue;
    if (!channel) {
      db().prepare('DELETE FROM setup_managed_overwrites WHERE guild_id = ? AND channel_id = ? AND target_id = ?')
        .run(guild.id, row.channel_id, targetId);
      report.skipped.push(`Removed stale permission tracking for deleted channel ${row.channel_id}.`);
      continue;
    }
    journalStep(runId, guild.id, `Reconciling old setup permission in #${channel.name}`, { channelId: channel.id, targetId });
    const current = snapshotOverwrite(channel.permissionOverwrites.cache.get(targetId));
    const original = parseSnapshot(row.original_state);
    const managed = parseSnapshot(row.managed_state);
    try {
      if (!managed) {
        if (original && sameSnapshot(current, original)) {
          report.skipped.push(`No change was needed for ${channel.name} (${targetId}); its earlier setup operation had not recorded a completed overwrite.`);
        } else {
          // The process may have stopped between Discord's update and the DB
          // journal write. Preserve the uncertain state and keep the record.
          report.warnings.push(`The prior overwrite for ${channel.name} (${targetId}) has no completion snapshot; it was preserved for manual review.`);
          continue;
        }
      } else if (original && sameSnapshot(current, managed)) {
        if (original.exists) {
          await channel.permissionOverwrites.edit(targetId, toOverwriteOptions(original, PermissionFlagsBits), {
            reason: 'EREBUS setup reconciliation: restore the pre-setup permission overwrite',
          });
        } else {
          await channel.permissionOverwrites.delete(targetId, 'EREBUS setup reconciliation: remove an obsolete EREBUS-managed overwrite');
        }
        report.applied.push(`Restored the previous permissions for ${channel.name} (${targetId}).`);
      } else {
        report.skipped.push(`Kept ${channel.name} (${targetId}) unchanged because its permissions no longer match EREBUS’s last applied state; a manual edit was preserved.`);
      }
    } catch (error) {
      // Keep the journal row so a later setup run can retry the restoration.
      report.warnings.push(`Could not reconcile old permissions for #${channel.name}: ${error.message}`);
      continue;
    }
    db().prepare('DELETE FROM setup_managed_overwrites WHERE guild_id = ? AND channel_id = ? AND target_id = ?')
      .run(guild.id, row.channel_id, targetId);
  }
}

async function applyPermissionChanges(guild, plan, report, { runId = null } = {}) {
  const bot = guild.members.me;
  if (!bot || !bot.permissions.has(PermissionFlagsBits.ManageChannels)) {
    report.warnings.push('Channel access changes skipped: EREBUS needs Manage Channels.');
    return;
  }
  const memberId = plan.memberRole?.id;
  const archiveIds = [...new Set([...archiveRoleIds(guild.id), ...(plan.adminRoles?.ids || [])])]
    .filter((id) => guild.roles.cache.has(String(id)) && String(id) !== String(memberId));
  const direct = new Map((plan.changes.staffDirectChannels || []).map((item) => [String(item.channelId), item.policy]));
  const staffIds = [...new Set([...(plan.staffRoles?.ids || []), ...(plan.adminRoles?.ids || [])])].filter((id) => {
    const role = guild.roles.cache.get(String(id));
    return role && !role.managed && role.id !== guild.id && String(id) !== String(memberId || '');
  });
  const restrictedIds = (plan.changes.restrictedStaffRoles || []).map((role) => role.id)
    .filter((id) => guild.roles.cache.has(String(id)) && !staffIds.includes(String(id)));
  const paymentIds = (plan.paymentRoles?.ids || []).filter((id) => guild.roles.cache.has(String(id)) && !staffIds.includes(String(id)) && String(id) !== String(memberId || ''));
  const desired = desiredPermissionTargets(guild, plan);

  // Restore only stale overwrites that EREBUS can prove it previously changed.
  // Any overwrite modified manually since that run is deliberately left alone.
  await restoreStaleManagedOverwrites(guild, desired, report, { runId });

  const applyOne = async (channel, targetId, permissions, reason, label, { managedOnly = false } = {}) => {
    try {
      if (managedOnly && !trackedRoleOverwriteIds(guild, channel).includes(String(targetId))) {
        report.skipped.push(`Preserved a manual role overwrite for ${targetId} in ${channel.name} (${channel.id}). Review effective access before relying on this policy.`);
        return;
      }
      const result = await applyManagedOverwrite(guild, channel, targetId, permissions, reason);
      if (!result.applied) {
        const message = result.reason === 'manual-change'
          ? `${label}: a manual permission edit was preserved; review it if this channel should follow the EREBUS policy.`
          : `${label}: an incomplete earlier operation was preserved for manual review.`;
        report.skipped.push(message);
      }
    } catch (error) {
      report.warnings.push(`${label}: ${error.message}`);
    }
  };

  for (const item of plan.changes.publicChannels) {
    const channel = guild.channels.cache.get(item.channelId);
    journalStep(runId, guild.id, `Applying public-channel permissions: #${item.channelName || channel?.name || item.channelId}`, { channelId: item.channelId, policy: 'public' });
    if (!textChannel(channel)) continue;
    const warningStart = report.warnings.length;
    const skippedStart = report.skipped.length;
    const publicAccess = {
      ViewChannel: true,
      ReadMessageHistory: true,
      UseApplicationCommands: true,
      SendMessages: Boolean(item.sendMessages),
      SendMessagesInThreads: Boolean(item.sendMessages),
      CreatePublicThreads: Boolean(item.sendMessages),
      CreatePrivateThreads: Boolean(item.sendMessages),
    };
    await applyOne(channel, guild.roles.everyone.id, publicAccess,
      'EREBUS setup: members may read information channels and chat only in community chat channels', `@everyone access failed in #${channel.name}`);
    if (memberId) await applyOne(channel, memberId, publicAccess,
      'EREBUS setup: apply Member read/chat policy', `Member access failed in #${channel.name}`);
    const staffChannelAccess = direct.get(String(channel.id));
    for (const roleId of staffChannelAccess ? staffIds : []) await applyOne(channel, roleId, staffChannelAccess,
      item.sendMessages
        ? 'EREBUS setup: allow staff to participate in approved community chat channels'
        : 'EREBUS setup: staff can read this public channel but cannot post here',
      `Staff access policy failed in #${channel.name}`);
    if (item.kind === 'purchases') {
      for (const roleId of paymentIds) await applyOne(channel, roleId, STAFF_READ_ONLY,
        'EREBUS setup: payment staff may read the purchase information channel without posting', `Payment staff read-only access failed in #${channel.name}`);
    }
    if (!item.sendMessages) {
      const explicitWriters = conflictingRoleOverwriteIds(guild, channel, [
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.SendMessagesInThreads,
        PermissionFlagsBits.CreatePublicThreads,
        PermissionFlagsBits.CreatePrivateThreads,
      ], [...staffIds, memberId, bot.id]);
      for (const roleId of explicitWriters) await applyOne(channel, roleId,
        { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false },
        'EREBUS setup: keep non-staff roles read-only in information channels', `Read-only role policy failed in #${channel.name}`, { managedOnly: true });
    }
    await applyOne(channel, bot.id, BOT_ACCESS,
      'EREBUS setup: enable EREBUS panel delivery', `Bot access failed in #${channel.name}`);
    if (report.warnings.length === warningStart && report.skipped.length === skippedStart) report.applied.push(`Access policy reconciled for #${channel.name}; members ${item.sendMessages ? 'can chat' : 'can view only'}.`);
    else report.skipped.push(`Access policy for #${channel.name} was only partially applied or preserved manual changes; review the audit report.`);
  }

  for (const item of plan.changes.staffVisibleCategories || []) {
    const category = guild.channels.cache.get(String(item.channelId));
    if (category?.type !== ChannelType.GuildCategory) continue;
    journalStep(runId, guild.id, `Granting staff read access to ${item.scope} category: ${category.name}`, { channelId: category.id, policy: 'staff-category-read-only' });
    const warningStart = report.warnings.length;
    const skippedStart = report.skipped.length;
    for (const roleId of staffIds) await applyOne(category, roleId, STAFF_READ_ONLY,
      'EREBUS access: staff can view Main and Support categories; posting is enabled only in approved chat channels, tickets and staff chat', `Staff category access failed in ${category.name}`);
    if (report.warnings.length === warningStart && report.skipped.length === skippedStart) {
      report.applied.push(`Staff can view all channels in ${category.name}; the category is read-only by default, with approved chat channels overridden individually.`);
    }
  }
  const alreadyHandled = new Set([...plan.changes.publicChannels, ...plan.changes.privateChannels, ...(plan.changes.voiceChannels || [])]
    .map((item) => String(item.channelId)));
  for (const [id, policy] of direct) {
    const channel = guild.channels.cache.get(id);
    if (!channel?.permissionOverwrites || alreadyHandled.has(id)) continue;
    for (const roleId of staffIds) await applyOne(channel, roleId, policy,
      'EREBUS setup: apply reviewed staff channel policy', `Staff access failed in ${channel.name}`);
  }

  if (plan.changes.privateChannels.length && !staffIds.length) {
    report.warnings.push('Private channels are being locked to @everyone and the bot, but no trusted staff role was identified. The server owner retains access; configure Staff, Support, Moderator or Administrator roles to grant team access.');
  }
  for (const item of plan.changes.privateChannels) {
    const channel = guild.channels.cache.get(item.channelId);
    journalStep(runId, guild.id, `Applying staff-only permissions: #${item.channelName || channel?.name || item.channelId}`, { channelId: item.channelId, policy: 'staff-only' });
    if (!textChannel(channel)) continue;
    const warningStart = report.warnings.length;
    const skippedStart = report.skipped.length;
    await applyOne(channel, guild.roles.everyone.id, { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: restrict staff-only channel', `@everyone restriction failed in #${channel.name}`);
    if (memberId) await applyOne(channel, memberId, { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: keep the Member role out of private staff channels', `Member restriction failed in #${channel.name}`);
    for (const roleId of restrictedIds) await applyOne(channel, roleId, { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: keep restricted roles out of staff-only channels', `Restricted role access failed in #${channel.name}`);
    const staffChat = String(channel.id) === String(plan.staffChatId);
    const staffCenter = String(channel.id) === String(plan.channels.staff?.id);
    const reviewChannel = channelAccess.isReviewChannel(channel);
    const transcriptArchive = channelAccess.isTranscriptArchive(channel) || String(channel.id) === String(plan.channels.ticketTranscripts?.id);
    const acceptedArchiveRoles = transcriptArchive ? archiveIds : [];
    for (const roleId of new Set([...staffIds, ...acceptedArchiveRoles])) {
      const role = guild.roles.cache.get(String(roleId));
      const roleName = channelAccess.norm(role?.name);
      const reviewEligible = /moderator|(^|-)mod($|-)|staff-manager|team-manager/.test(roleName);
      const archiveReadOnly = { ViewChannel: true, ReadMessageHistory: true, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false };
      const privatePolicy = staffChat ? staffAccess.staffPolicy(true, true)
        : transcriptArchive && acceptedArchiveRoles.includes(roleId) ? archiveReadOnly
          : staffCenter ? STAFF_READ_ONLY : reviewChannel && reviewEligible ? STAFF_ACCESS : staffAccess.staffPolicy(false);
      await applyOne(channel, roleId, privatePolicy,
        'EREBUS setup: restrict staff to staff chat, approved review queues and actual ticket channels', `Staff access policy failed in #${channel.name}`);
    }
    const explicitViewers = conflictingRoleOverwriteIds(guild, channel, [PermissionFlagsBits.ViewChannel], [...staffIds, ...acceptedArchiveRoles, memberId, bot.id]);
    for (const roleId of explicitViewers) await applyOne(channel, roleId,
      { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: restrict non-staff role access to private staff channels', `Private role restriction failed in #${channel.name}`, { managedOnly: true });
    await applyOne(channel, bot.id, BOT_ACCESS,
      'EREBUS setup: allow EREBUS to manage staff channel panels and logs', `Bot access failed in #${channel.name}`);
    if (report.warnings.length === warningStart && report.skipped.length === skippedStart) report.applied.push(`Staff-only access reconciled for #${channel.name}.`);
    else report.skipped.push(`Staff-only access for #${channel.name} was only partially applied or preserved manual changes; review the audit report.`);
  }

  for (const item of plan.changes.paymentChannels || []) {
    const channel = guild.channels.cache.get(item.channelId);
    journalStep(runId, guild.id, `Applying private purchase permissions: #${item.channelName || channel?.name || item.channelId}`, { channelId: item.channelId, policy: 'private-purchase' });
    if (!textChannel(channel)) continue;
    const warningStart = report.warnings.length;
    const skippedStart = report.skipped.length;
    await applyOne(channel, guild.roles.everyone.id, { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: restrict private payment channel', `@everyone restriction failed in #${channel.name}`);
    if (memberId) await applyOne(channel, memberId, { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: keep Member role out of private payment channel', `Member restriction failed in #${channel.name}`);
    for (const roleId of restrictedIds) await applyOne(channel, roleId, { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: keep restricted roles out of private payment channel', `Restricted role access failed in #${channel.name}`);
    for (const roleId of staffIds) await applyOne(channel, roleId, { ViewChannel: false, ReadMessageHistory: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: keep staff out of private payment operations channels', `Staff restriction failed in #${channel.name}`);
    for (const roleId of paymentIds) await applyOne(channel, roleId, STAFF_ACCESS,
      'EREBUS setup: allow payment team in private payment channel', `Payment role access failed in #${channel.name}`);
    const explicitViewers = conflictingRoleOverwriteIds(guild, channel, [PermissionFlagsBits.ViewChannel], [...staffIds, ...paymentIds, memberId, bot.id]);
    for (const roleId of explicitViewers) await applyOne(channel, roleId,
      { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false, UseApplicationCommands: false },
      'EREBUS setup: restrict non-staff role access to private payment channels', `Private payment role restriction failed in #${channel.name}`, { managedOnly: true });
    await applyOne(channel, bot.id, BOT_ACCESS,
      'EREBUS setup: allow EREBUS in private payment channel', `Bot access failed in #${channel.name}`);
    if (report.warnings.length === warningStart && report.skipped.length === skippedStart) report.applied.push(`Private purchase access reconciled for #${channel.name}.`);
    else report.skipped.push(`Private purchase access for #${channel.name} was only partially applied or preserved manual changes; review the audit report.`);
  }

  for (const item of plan.changes.voiceChannels || []) {
    const channel = guild.channels.cache.get(item.channelId);
    journalStep(runId, guild.id, `Applying community voice permissions: ${item.channelName || channel?.name || item.channelId}`, { channelId: item.channelId, policy: 'community-voice' });
    if (!voiceChannel(channel)) continue;
    const warningStart = report.warnings.length;
    for (const roleId of staffIds) await applyOne(channel, roleId, VOICE_STAFF_ACCESS,
      'EREBUS setup: allow staff to use community voice text chat', `Staff voice text access failed in #${channel.name}`);
    if (report.warnings.length === warningStart) report.applied.push(`Community voice access reconciled for ${channel.name}.`);
    else report.skipped.push(`Community voice access for ${channel.name} was only partially applied; review the warnings.`);
  }

  // Separate categories route each ticket type. Apply explicit private access
  // here too; child ticket channels inherit these defaults before their own
  // member/staff overwrites are created.
  for (const [ticketType, item] of Object.entries(plan.ticketCategories || {})) {
    const category = guild.channels.cache.get(String(item?.id || ''));
    if (category?.type !== ChannelType.GuildCategory) continue;
    journalStep(runId, guild.id, `Applying ticket-category permissions: ${category.name}`, { channelId: category.id, ticketType, policy: 'private-ticket-category' });
    const warningStart = report.warnings.length;
    const skippedStart = report.skipped.length;
    // Queue categories are visible only to trusted staff; ticket channels
    // grant their opener an explicit member-level allow.
    const categoryClosed = { ViewChannel: false, ReadMessageHistory: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false };
    await applyOne(category, guild.roles.everyone.id, categoryClosed,
      'EREBUS setup: hide ticket queues from @everyone', `@everyone category privacy failed in ${category.name}`);
    if (memberId) await applyOne(category, memberId, categoryClosed,
      'EREBUS setup: hide ticket queues from Member', `Member category privacy failed in ${category.name}`);
    for (const roleId of restrictedIds) await applyOne(category, roleId, { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false },
      'EREBUS setup: keep restricted roles out of ticket categories', `Restricted role policy failed in ${category.name}`);
    const explicitViewers = conflictingRoleOverwriteIds(guild, category, [PermissionFlagsBits.ViewChannel], [...staffIds, memberId, bot.id]);
    for (const roleId of explicitViewers) await applyOne(category, roleId, { ViewChannel: false, SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false },
      'EREBUS setup: prevent untrusted roles from viewing ticket categories', `Untrusted role restriction failed in ${category.name}`, { managedOnly: true });
    for (const roleId of staffIds) await applyOne(category, roleId, STAFF_READ_ONLY,
      'EREBUS setup: allow trusted staff and administrators to manage tickets', `Staff access failed in ${category.name}`);
    const innerCircleIds = [...guild.roles.cache.values()].filter(channelAccess.isInnerCircleRole).map((role) => String(role.id));
    for (const roleId of innerCircleIds) await applyOne(category, roleId, categoryClosed,
      'EREBUS setup: keep Inner Circle out of ticket category containers; grant access on concrete tickets only', `Inner Circle category restriction failed in ${category.name}`);
    await applyOne(category, bot.id, BOT_ACCESS,
      'EREBUS setup: allow EREBUS to create and manage tickets', `Bot access failed in ${category.name}`);
    if (report.warnings.length === warningStart && report.skipped.length === skippedStart) report.applied.push(`Private ticket permissions reconciled for ${category.name}.`);
    else report.skipped.push(`Ticket-category permissions for ${category.name} were partially applied or a manual permission edit was preserved.`);
  }

  // Existing tickets can be unsynced from their category and may have been
  // created before a staff role was added. Grant the configured staff roles
  // directly on every active ticket channel so assigning the role is enough;
  // no individual user overwrite is needed.
  const activeTickets = db().prepare(`SELECT id, channel_id FROM tickets WHERE guild_id = ? AND status IN ('open','closing')`).all(guild.id);
  for (const ticket of activeTickets) {
    const ticketChannel = guild.channels.cache.get(String(ticket.channel_id));
    if (!textChannel(ticketChannel)) continue;
    for (const roleId of (direct.has(String(ticketChannel.id)) ? [] : staffIds)) await applyOne(ticketChannel, roleId, staffAccess.staffPolicy(true, true),
      `EREBUS access: all trusted staff roles can work in active ticket #${ticket.id}`,
      `Staff ticket access failed for ticket #${ticket.id}`);
  }

  // Role-level overwrites now control team access. Remove reversible legacy
  // per-member restrictions so newly assigned Support roles work automatically.
  await channelAccess.applyGuildMemberPolicies(guild, report);
}

function reportObsoleteTicketCategories(guild, plan, report) {
  const desired = new Set(Object.values(plan.ticketCategories || {})
    .map((item) => item?.id).filter(Boolean).map(String));
  if (plan.ticketCategory?.id) desired.add(String(plan.ticketCategory.id));
  const rows = db().prepare('SELECT channel_id, category_key FROM setup_managed_categories WHERE guild_id = ?').all(guild.id);
  for (const row of rows) {
    const channelId = String(row.channel_id);
    if (desired.has(channelId)) continue;
    const category = guild.channels.cache.get(channelId);
    if (category?.type === ChannelType.GuildCategory) {
      report.skipped.push(`Obsolete EREBUS queue ${category.name} (${channelId}) is available for owner review.`);
    }
  }
}

function systemChannelOverwrites(guild, client, plan, isPrivate, channelKey = null) {
  const everyone = guild.roles.everyone.id;
  const memberId = String(plan.memberRole?.id || '');
  const staffIds = [...new Set([...(plan.staffRoles?.ids || []), ...(plan.adminRoles?.ids || [])])]
    .map(String).filter((id) => id && id !== everyone && id !== memberId && guild.roles.cache.has(id));
  const restrictedIds = (plan.changes.restrictedStaffRoles || []).map((role) => String(role.id))
    .filter((id) => guild.roles.cache.has(id) && !staffIds.includes(id) && id !== memberId);
  const noPost = [PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads,
    PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.CreatePrivateThreads];
  const bot = { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.EmbedLinks] };
  if (isPrivate) {
    const key = String(channelKey || '').toLowerCase();
    const archiveIds = key === 'tickettranscripts'
      ? [...new Set([...archiveRoleIds(guild.id), ...(plan.adminRoles?.ids || [])])]
        .filter((id) => id !== everyone && id !== memberId && guild.roles.cache.has(id)) : [];
    const staffOverwrites = [...new Set([...staffIds, ...archiveIds])].flatMap((id) => {
      const role = guild.roles.cache.get(id);
      const roleName = channelAccess.norm(role?.name);
      const reviewEligible = /moderator|(^|-)mod($|-)|staff-manager|team-manager/.test(roleName);
      if (key === 'staff') return [{ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: noPost }];
      if (['applicationreview', 'vouchreview'].includes(key) && reviewEligible) {
        return [{ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks] }];
      }
      if (key === 'tickettranscripts' && archiveIds.includes(id)) {
        return [{ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: noPost }];
      }
      // Logs and unknown private destinations are not broadly visible to staff.
      return [{ id, deny: [PermissionFlagsBits.ViewChannel, ...noPost] }];
    });
    return [
      { id: everyone, deny: [PermissionFlagsBits.ViewChannel, ...noPost] },
      ...(memberId && guild.roles.cache.has(memberId) ? [{ id: memberId, deny: [PermissionFlagsBits.ViewChannel, ...noPost] }] : []),
      ...restrictedIds.filter((id) => !archiveIds.includes(id)).map((id) => ({ id, deny: [PermissionFlagsBits.ViewChannel, ...noPost] })),
      ...staffOverwrites,
      bot,
    ];
  }
  return [
    { id: everyone, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: noPost },
    ...(memberId && guild.roles.cache.has(memberId) ? [{ id: memberId, allow: [PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.ReadMessageHistory], deny: noPost }] : []),
    ...restrictedIds.map((id) => ({ id, deny: [PermissionFlagsBits.ViewChannel, ...noPost] })),
    // Newly provisioned public panels are read-only to staff by default. Chat
    // permissions are granted separately to General/Party Up and voice chat.
    ...staffIds.map((id) => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: noPost })),
    bot,
  ];
}

async function provisionSystemChannels(client, guild, plan, report, { runId = null } = {}) {
  const bot = guild.members.me;
  if (!plan.changes.createChannels?.length) return;
  if (!bot?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    for (const spec of plan.changes.createChannels) report.warnings.push(`Could not provision #${spec.name}: EREBUS needs Manage Channels.`);
    return;
  }
  for (const spec of plan.changes.createChannels) {
    let channel = [...guild.channels.cache.values()].find((candidate) =>
      textChannel(candidate) && normalise(candidate.name) === normalise(spec.name),
    ) || null;
    if (!channel) {
      journalStep(runId, guild.id, `Creating ${spec.private ? 'private' : 'public'} system channel: #${spec.name}`, { channelKey: spec.key, channelName: spec.name, private: Boolean(spec.private) });
      try {
        channel = await guild.channels.create({
          name: spec.name,
          type: ChannelType.GuildText,
          permissionOverwrites: systemChannelOverwrites(guild, client, plan, Boolean(spec.private), spec.key),
          reason: `EREBUS /setup all: provision missing ${spec.key} system destination`,
        });
        report.applied.push(`Created ${spec.private ? 'private' : 'public read-only'} #${channel.name} system destination.`);
      } catch (error) {
        report.warnings.push(`Could not create #${spec.name}: ${error.message}`);
        continue;
      }
    }
    if (!textChannel(channel) || channel.guildId !== guild.id) {
      report.warnings.push(`Skipped ${spec.key}: #${spec.name} did not resolve to a text channel in this server.`);
      continue;
    }

    if (spec.key === 'logs') {
      plan.logChannel = { id: channel.id, name: channel.name };
    } else {
      plan.channels[spec.key] = { id: channel.id, name: channel.name, changed: true };
      setSetting(guild.id, `channels.${spec.key}`, channel.id);
    }
    if (spec.private) {
      if (!plan.changes.privateChannels.some((item) => String(item.channelId) === String(channel.id))) {
        plan.changes.privateChannels.push({ channelId: channel.id, channelName: channel.name });
      }
    } else {
      const rule = PUBLIC_CHANNEL_RULES.find(([, , , panelKey]) => panelKey === spec.key);
      const sendMessages = Boolean(rule?.[2]);
      if (!plan.changes.publicChannels.some((item) => String(item.channelId) === String(channel.id))) {
        plan.changes.publicChannels.push({ kind: rule?.[0] || spec.key, channelId: channel.id, channelName: channel.name, sendMessages });
      }
    }
  }
}

async function retireLegacyTicketEntryChannels(client, guild, plan, report, { runId = null } = {}) {
  const retired = [];
  for (const ticketType of Object.keys(TICKET_TYPE_LABELS)) {
    const savedId = setting(guild.id, `ticket.categoryEntryChannels.${ticketType}`, null);
    if (!savedId) continue;
    let channel = guild.channels.cache.get(String(savedId));
    if (!channel) channel = await guild.channels.fetch(String(savedId)).catch(() => null);
    const categoryId = setting(guild.id, `ticket.categories.${ticketType}`, null);
    const tracked = textChannel(channel) && normalise(channel.name) === 'open-ticket'
      && categoryId && String(channel.parentId || '') === String(categoryId);
    if (!tracked) {
      report.skipped.push(`Left legacy ${ticketType} entry channel untouched because it no longer matches its tracked category.`);
      continue;
    }
    const messageId = setting(guild.id, `ticket.categoryEntryMessages.${ticketType}`, null);
    if (messageId) {
      const message = await channel.messages.fetch(String(messageId)).catch(() => null);
      const customIds = JSON.stringify(message?.components || []);
      if (message && message.author?.id === client.user.id && customIds.includes(`e3:ticket:openType:${ticketType}`)) {
        try {
          await message.delete('EREBUS setup: retire per-category panel; use the single public ticket selector');
          report.applied.push(`Removed the old ${ticketType} ticket panel from #${channel.name}.`);
        } catch (error) {
          report.warnings.push(`Could not remove the old ${ticketType} panel from #${channel.name}: ${error.message}`);
        }
      }
    }
    plan.changes.publicChannels = (plan.changes.publicChannels || []).filter((item) => String(item.channelId) !== String(channel.id));
    if (!plan.changes.privateChannels.some((item) => String(item.channelId) === String(channel.id))) {
      plan.changes.privateChannels.push({ channelId: channel.id, channelName: channel.name, legacyTicketEntry: true, ticketType });
    }
    retired.push({ ticketType, channelId: channel.id });
    journalStep(runId, guild.id, `Locking old ${ticketType} ticket entry channel`, { ticketType, channelId: channel.id, categoryId });
  }
  return retired;
}

async function withTimeout(promise, milliseconds, label) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} exceeded ${milliseconds}ms`)), milliseconds);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function verifyProvisionedSetup(client, guild, plan, report, { runId = null } = {}) {
  const bot = guild.members.me;
  const permission = (channel, subject, name) => {
    try { return channel?.permissionsFor(subject)?.has(name) ?? null; }
    catch { return null; }
  };
  const resolveChannel = async (id) => {
    if (!id) return null;
    return guild.channels.cache.get(String(id)) || await guild.channels.fetch(String(id)).catch(() => null);
  };
  const staffIds = [...new Set([...(plan.staffRoles?.ids || []), ...(plan.adminRoles?.ids || [])])]
    .filter((id) => guild.roles.cache.has(String(id)) && String(id) !== String(plan.memberRole?.id || '') && String(id) !== guild.id);
  const verifiedCategories = [];
  for (const [ticketType, item] of Object.entries(plan.ticketCategories || {})) {
    const categoryId = setting(guild.id, `ticket.categories.${ticketType}`, item?.id || null);
    const category = await resolveChannel(categoryId);
    if (category?.type !== ChannelType.GuildCategory) {
      report.warnings.push(`Verification failed: the ${ticketType} category is missing.`);
      continue;
    }
    if (normalise(category.name) !== normalise(item?.name || `TICKETS • ${ticketType.toUpperCase()}`)) {
      report.warnings.push(`Verification failed: ${ticketType} points to unexpected category ${category.name}.`);
      continue;
    }
    if (permission(category, guild.roles.everyone, PermissionFlagsBits.ViewChannel) !== false) {
      report.warnings.push(`Verification failed: ${category.name} is visible to @everyone.`);
      continue;
    }
    const memberRole = plan.memberRole?.id ? guild.roles.cache.get(String(plan.memberRole.id)) : null;
    if (memberRole && permission(category, memberRole, PermissionFlagsBits.ViewChannel) !== false) {
      report.warnings.push(`Verification failed: ${category.name} is visible to the Member role.`);
      continue;
    }
    if (staffIds.length && !staffIds.some((id) => permission(category, guild.roles.cache.get(String(id)), PermissionFlagsBits.ViewChannel) === true)) {
      report.warnings.push(`Verification failed: no configured staff role can see ${category.name}.`);
      continue;
    }
    verifiedCategories.push(ticketType);
  }

  const support = await resolveChannel(plan.channels.support?.id || setting(guild.id, 'channels.support', null));
  const supportPanel = panels.row(guild.id, 'support');
  let supportMessage = null;
  if (textChannel(support) && supportPanel?.message_id && String(supportPanel.channel_id) === String(support.id)) {
    supportMessage = await support.messages.fetch(String(supportPanel.message_id)).catch(() => null);
  }
  const selectorReady = Boolean(supportMessage && JSON.stringify(supportMessage.components || []).includes('e3:ticket:open'));
  if (!selectorReady) report.warnings.push('Verification failed: the single public ticket selector is missing from the configured tickets channel.');

  for (const ticketType of Object.keys(TICKET_TYPE_LABELS)) {
    const legacyId = setting(guild.id, `ticket.categoryEntryChannels.${ticketType}`, null);
    if (!legacyId) continue;
    const legacy = await resolveChannel(legacyId);
    if (textChannel(legacy) && permission(legacy, guild.roles.everyone, PermissionFlagsBits.ViewChannel) === false) {
      clearSetting(guild.id, `ticket.categoryEntryChannels.${ticketType}`);
      clearSetting(guild.id, `ticket.categoryEntryMessages.${ticketType}`);
      report.applied.push(`Retired old ${ticketType} public entry; it is now staff-only.`);
    } else if (legacy) report.warnings.push(`Old ${ticketType} entry channel is still visible and needs privacy repair.`);
  }

  const vouches = await resolveChannel(setting(guild.id, 'channels.vouches', null));
  if (!textChannel(vouches)) report.warnings.push('Verification failed: public #vouches is missing.');
  else {
    const required = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles];
    const missing = required.filter((name) => permission(vouches, bot, name) !== true);
    if (missing.length) report.warnings.push(`Verification failed: EREBUS is missing ${missing.map(String).join(', ')} in #${vouches.name}.`);
  }
  const vouchPanel = panels.row(guild.id, 'vouches');
  const vouchPanelChannel = vouchPanel?.channel_id ? await resolveChannel(vouchPanel.channel_id) : null;
  const vouchPanelMessage = textChannel(vouchPanelChannel) && vouchPanel?.message_id
    ? await vouchPanelChannel.messages.fetch(String(vouchPanel.message_id)).catch(() => null) : null;
  if (!vouchPanelMessage) report.warnings.push('Verification failed: the vouch panel message is missing; inspect the vouches panel sync warning.');

  const transcripts = await resolveChannel(setting(guild.id, 'channels.ticketTranscripts', null));
  if (!textChannel(transcripts)) report.warnings.push('Verification failed: private #ticket-transcripts is missing.');
  else {
    if (permission(transcripts, guild.roles.everyone, PermissionFlagsBits.ViewChannel) !== false) report.warnings.push('Verification failed: #ticket-transcripts is visible to @everyone.');
    if (permission(transcripts, bot, PermissionFlagsBits.SendMessages) !== true || permission(transcripts, bot, PermissionFlagsBits.AttachFiles) !== true) report.warnings.push('Verification failed: EREBUS cannot upload transcripts.');
  }
  const review = await resolveChannel(setting(guild.id, 'channels.vouchReview', null));
  if (textChannel(review) && permission(review, guild.roles.everyone, PermissionFlagsBits.ViewChannel) !== false) report.warnings.push('Verification failed: #vouch-review is not private; vouches will publish directly.');
  const staffCenter = await resolveChannel(plan.channels.staff?.id || setting(guild.id, 'channels.staff', null));
  if (!textChannel(staffCenter) || permission(staffCenter, guild.roles.everyone, PermissionFlagsBits.ViewChannel) !== false) report.warnings.push('Verification failed: private #staff-center is missing or public.');

  const summary = `Setup verification: ${verifiedCategories.length}/${Object.keys(plan.ticketCategories || {}).length} queues are staff-only; ${selectorReady ? 'one public selector confirmed' : 'public selector missing'} in ${support ? `#${support.name}` : '#tickets'}; vouch panel ${vouchPanelMessage ? 'confirmed' : 'missing'}; transcript archive checked.`;
  journalStep(runId, guild.id, 'Verifying staff-only ticket queues, single public selector and system destinations', {
    verifiedTicketCategories: verifiedCategories,
    supportChannelId: support?.id || null,
    singleSelectorReady: selectorReady,
    vouchPanelReady: Boolean(vouchPanelMessage),
    vouchesChannelId: vouches?.id || null,
    transcriptChannelId: transcripts?.id || null,
    reviewChannelId: review?.id || null,
    staffCenterChannelId: staffCenter?.id || null,
  });
  report.applied.push(summary);
}

async function applyPlan(client, guild, input, { runId = null } = {}) {
  const plan = normalisePlan(input);
  if (!guild?.id || String(plan.guildId) !== String(guild.id)) throw new UserError('This setup plan belongs to a different server. Run /setup all again here.');
  const report = createJournaledReport(runId, guild.id);
  journalStep(runId, guild.id, 'Setup apply started', { guildId: guild.id });
  
  if (!plan.memberRole) report.warnings.push('No automatic Member role was identified. Set one in /control → Roles before relying on automatic join access.');
  if (plan.staffRoles.missing?.length) report.warnings.push(`${plan.staffRoles.missing.length} missing staff role(s) were excluded from the effective staff list.`);
  if (plan.adminRoles.missing?.length) report.warnings.push(`${plan.adminRoles.missing.length} missing administrator role(s) were excluded from the effective EREBUS admin list.`);
  if (plan.changes.clientCategories?.length) report.skipped.push('Customer categories were left unchanged to protect private customer channels.');
  const apply = (key, value, label) => {
    if (value === undefined || value === null) return;
    journalStep(runId, guild.id, `Saving configuration: ${key}`, { setting: key, label });
    try { setSetting(guild.id, key, value); report.applied.push(label); }
    catch (error) { report.warnings.push(`${label}: ${error.message}`); }
  };

  // Upload the approved custom icons to exact-name role matches. This only changes
  // each role's icon field; names, colors, permissions and hierarchy are preserved.
  journalStep(runId, guild.id, 'Applying custom transparent white role icons', { targets: plan.roleIcons.targets.length });
  await roleIcons.applyRoleIcons(guild, plan.roleIcons, report);

  reportObsoleteTicketCategories(guild, plan, report);

  // Create only the ticket categories explicitly requested by the owner. No ticket
  // channels are created until a member opens a ticket.
  const botForCategories = guild.members.me;
  if (!botForCategories?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    report.warnings.push('Ticket categories were not created: EREBUS needs Manage Channels.');
  } else {
    for (const [ticketType, item] of Object.entries(plan.ticketCategories || {})) {
      let category = item.id ? guild.channels.cache.get(String(item.id)) : null;
      if (category?.type !== ChannelType.GuildCategory) category = null;
      if (item.id && !category) category = await guild.channels.fetch(String(item.id)).catch(() => null);
      if (category?.type !== ChannelType.GuildCategory) category = null;
      if (!category) {
        journalStep(runId, guild.id, `Creating ticket category: ${item.name}`, { ticketType, categoryName: item.name });
        try {
          const categoryClosed = [PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.CreatePrivateThreads];
          const categoryOverwrites = [
            { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, ...categoryClosed] },
            { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.AttachFiles] },
          ];
          if (plan.memberRole?.id && guild.roles.cache.has(String(plan.memberRole.id))) {
            categoryOverwrites.push({ id: String(plan.memberRole.id), deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, ...categoryClosed] });
          }
          for (const roleId of [...new Set([...(plan.staffRoles.ids || []), ...(plan.adminRoles.ids || [])])]) {
            const role = guild.roles.cache.get(String(roleId));
            if (role && !role.managed && role.id !== guild.id) {
              categoryOverwrites.push({ id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: categoryClosed });
            }
          }
          category = await guild.channels.create({
            name: item.name,
            type: ChannelType.GuildCategory,
            permissionOverwrites: categoryOverwrites,
            reason: 'EREBUS /setup all: create staff-only ticket routing queue category',
          });
          db().prepare(`INSERT OR REPLACE INTO setup_managed_categories (guild_id, channel_id, category_key, created_at) VALUES (?, ?, ?, ?)`)
            .run(guild.id, category.id, ticketType, Date.now());
          report.applied.push(`Created ticket category ${category.name}.`);
        } catch (error) {
          report.warnings.push(`Could not create ${item.name}: ${error.message}`);
          continue;
        }
      }
      if (category?.type === ChannelType.GuildCategory) {
        // Feed newly-created categories back into the live plan. The following
        // overwrite reconciliation and baseline tracker must see the IDs
        // created during this same /setup all run, not just IDs from the preview.
        plan.ticketCategories[ticketType] = { id: category.id, name: category.name, create: false };
        apply(`ticket.categories.${ticketType}`, category.id, `Ticket route ${ticketType} → ${category.name}`);
      }
    }
  }

  // Provision missing core destinations (including public vouches and private
  // review/archive channels) only after the owner has approved the setup plan.
  await provisionSystemChannels(client, guild, plan, report, { runId });

  // Repair existing open ticket placement after every per-type category has
  // been resolved. setParent(lockPermissions:false) preserves participant and
  // staff-specific overwrites instead of syncing them to the category.
  for (const preview of plan.changes.routeMoves) {
    const ticket = db().prepare("SELECT id, channel_id, category FROM tickets WHERE id = ? AND guild_id = ? AND status = 'open'")
      .get(preview.id, guild.id);
    if (!ticket || String(ticket.channel_id) !== String(preview.channel_id) || ticket.category !== preview.category) continue;
    const targetId = setting(guild.id, `ticket.categories.${ticket.category}`, null);
    const target = targetId ? guild.channels.cache.get(String(targetId)) : null;
    if (target?.type !== ChannelType.GuildCategory) {
      report.warnings.push(`Open ticket #${ticket.id} was not moved: its ${ticket.category} category is unavailable.`);
      continue;
    }
    let ticketChannel = guild.channels.cache.get(String(ticket.channel_id));
    if (!ticketChannel) ticketChannel = await guild.channels.fetch(String(ticket.channel_id)).catch(() => null);
    if (!ticketChannel || ticketChannel.type !== ChannelType.GuildText) {
      report.skipped.push(`Open ticket #${ticket.id} was not moved because its channel no longer exists.`);
      continue;
    }
    if (String(ticketChannel.parentId || '') === String(target.id)) continue;
    if (String(ticketChannel.parentId || '') !== String(preview.fromParentId || '')
      || (preview.targetParentId && String(target.id) !== String(preview.targetParentId))) {
      report.skipped.push(`Ticket #${ticket.id} changed after the preview. Create a fresh setup preview to review its route.`);
      continue;
    }
    journalStep(runId, guild.id, `Moving ticket #${ticket.id} to ${target.name}`, { ticketId: ticket.id, channelId: ticketChannel.id, categoryId: target.id, ticketType: ticket.category });
    try {
      const moved = await ticketChannel.setParent(target.id, { lockPermissions: false, reason: `EREBUS setup: correct ${ticket.category} ticket category` });
      if (String(moved.parentId || '') !== String(target.id)) throw new Error('Discord did not confirm the requested parent category');
      report.applied.push(`Moved existing ticket #${ticket.id} into ${target.name}; individual permissions were preserved.`);
    } catch (error) {
      report.warnings.push(`Could not move ticket #${ticket.id} into ${target.name}: ${error.message}`);
    }
  }

  // The transcript archive is mandatory for the requested close workflow.
  // Reuse an existing match; otherwise create exactly one private text channel.
  let transcriptChannel = plan.channels.ticketTranscripts?.id
    ? guild.channels.cache.get(String(plan.channels.ticketTranscripts.id))
    : null;
  if (!textChannel(transcriptChannel)) {
    transcriptChannel = [...guild.channels.cache.values()].find((channel) => textChannel(channel) && normalise(channel.name) === 'ticket-transcripts') || null;
  }
  if (!transcriptChannel && botForCategories?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    const archiveStaffIds = [...new Set([...archiveRoleIds(guild.id), ...(plan.adminRoles.ids || [])])]
      .filter((id) => { const role = guild.roles.cache.get(String(id)); return role && !role.managed && role.id !== guild.id; });
    const archiveOverwrites = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.CreatePrivateThreads] },
      ...archiveStaffIds.map((id) => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads] })),
      { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ManageChannels] },
    ];
    journalStep(runId, guild.id, 'Creating private ticket transcript archive channel', { channelName: 'ticket-transcripts' });
    try {
      transcriptChannel = await guild.channels.create({
        name: 'ticket-transcripts',
        type: ChannelType.GuildText,
        permissionOverwrites: archiveOverwrites,
        reason: 'EREBUS /setup all: create private archive for closed ticket transcripts',
      });
      report.applied.push('Created private #ticket-transcripts for closed-ticket transcripts and archive records.');
      if (!archiveStaffIds.length) report.warnings.push('The transcript archive is private to the server owner and EREBUS until a trusted staff or administrator role is configured.');
    } catch (error) {
      report.warnings.push(`Could not create private #ticket-transcripts: ${error.message}`);
    }
  }
  if (textChannel(transcriptChannel)) {
    plan.channels.ticketTranscripts = { id: transcriptChannel.id, name: transcriptChannel.name, changed: true };
    if (!plan.changes.privateChannels.some((item) => String(item.channelId) === String(transcriptChannel.id))) {
      plan.changes.privateChannels.push({ channelId: transcriptChannel.id, channelName: transcriptChannel.name });
    }
  }

  // Save only destinations that still exist in the same guild.
  for (const [key, item] of Object.entries(plan.channels)) {
    const channel = guild.channels.cache.get(String(item.id));
    if (!textChannel(channel) || channel.guildId !== guild.id) {
      report.warnings.push(`The selected ${key} channel is no longer available; the previous setting was kept.`);
      continue;
    }
    if (String(setting(guild.id, `channels.${key}`, '') || '') !== channel.id) apply(`channels.${key}`, channel.id, `${key} → #${channel.name}`);
  }

  if (plan.ticketCategory) {
    const category = guild.channels.cache.get(String(plan.ticketCategory.id));
    if (category?.type === ChannelType.GuildCategory && String(setting(guild.id, 'channels.ticketCategory', '') || '') !== category.id) {
      apply('channels.ticketCategory', category.id, `Ticket routing → ${category.name}`);
    }
  }

  if (plan.memberRole) {
    const role = guild.roles.cache.get(String(plan.memberRole.id));
    const bot = guild.members.me;
    if (role && !role.managed && role.id !== guild.id && !role.permissions.has(PermissionFlagsBits.Administrator)
      && bot?.permissions.has(PermissionFlagsBits.ManageRoles) && bot.roles.highest.position > role.position
      && !new Set([...(plan.staffRoles.ids || []), ...(plan.adminRoles.ids || [])]).has(role.id)) {
      if (String(setting(guild.id, 'roles.member', '') || '') !== role.id) apply('roles.member', role.id, `Automatic Member role → ${role.name}`);
    } else {
      report.warnings.push(`The detected role ${plan.memberRole.name} was not assigned as Member; check Manage Roles, hierarchy and staff-role configuration.`);
    }
  }

  if (plan.staffRoles.source === 'detected' && plan.staffRoles.ids.length) {
    const safe = filterStaffRoleIds(plan.staffRoles.ids.filter((id) => {
      const role = guild.roles.cache.get(String(id));
      return role && !role.managed && !STAFF_EXCLUDE.test(role.name) && String(id) !== String(setting(guild.id, 'roles.member', '') || '');
    }), guild.id, setting(guild.id, 'roles.member', null));
    if (safe.length) {
      apply('staff.roles', safe, `Trusted staff access → ${safe.map((id) => guild.roles.cache.get(id)?.name || 'Role').join(', ')}`);
      apply('staff.roles.locked', false, 'Automatic safe staff-role detection enabled');
    }
  } else if (plan.staffRoles.source === 'existing') {
    report.skipped.push('Existing trusted staff-role settings were preserved.');
  } else if (plan.staffRoles.source === 'recognized') {
    report.skipped.push('Recognized Support / Staff / Moderator roles were included without replacing the manually managed staff-role list.');
  }
  if (plan.staffRoles.source === 'sanitized') {
    apply('staff.roles', plan.staffRoles.ids, `Removed untrusted/invalid roles from staff access (${plan.staffRoles.ids.length} retained).`);
  }
  if (['detected', 'sanitized'].includes(plan.adminRoles.source)) {
    apply('admin.roles', plan.adminRoles.ids, `EREBUS administrator roles → ${plan.adminRoles.ids.map((id) => guild.roles.cache.get(id)?.name || 'Role').join(', ') || 'none'}`);
  } else if (plan.adminRoles.source === 'existing') {
    report.skipped.push('Existing EREBUS administrator-role settings were preserved.');
  }
  // Legacy payment-role configuration is deliberately retired; no specialist role is inferred.
  if (setting(guild.id, 'payment.roles', null) !== null) apply('payment.roles', [], 'Removed legacy payment-specific role routing.');

  const configuredReviewChannel = plan.channels.vouchReview?.id
    ? guild.channels.cache.get(String(plan.channels.vouchReview.id))
    : null;
  const trustedReviewRoles = [...new Set([...(plan.staffRoles.ids || []), ...(plan.adminRoles.ids || [])])];
  const reviewEveryoneCanView = textChannel(configuredReviewChannel)
    ? configuredReviewChannel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)
    : true;
  const reviewStaffCanView = textChannel(configuredReviewChannel) && trustedReviewRoles.some((id) => {
    const role = guild.roles.cache.get(String(id));
    return role && configuredReviewChannel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel);
  });
  const canUseReviewQueue = Boolean(textChannel(configuredReviewChannel)
    && reviewEveryoneCanView === false && reviewStaffCanView);
  if (canUseReviewQueue) {
    apply('vouch.approval', true, 'Vouch submissions require staff approval in the private review queue');
  } else {
    apply('vouch.approval', false, 'Vouch submissions publish directly because no usable private staff review queue is configured');
    if (plan.channels.vouchReview && !canUseReviewQueue) report.warnings.push('A review-queue channel was detected but no trusted staff role is configured; vouches will publish directly instead of becoming stuck in an unreviewable queue.');
  }

  if (plan.logChannel) {
    const channel = guild.channels.cache.get(String(plan.logChannel.id));
    if (textChannel(channel) && String(setting(guild.id, 'logging.default', '') || '') !== channel.id) {
      apply('logging.default', channel.id, `Default audit route → #${channel.name}`);
    }
  }

  // Initialize AutoMod on first setup only; never overwrite a server's existing opt-out or rule tuning.
  if (!db().prepare('SELECT enabled FROM automod_config WHERE guild_id = ?').get(guild.id)) {
    journalStep(runId, guild.id, 'Initializing default AutoMod rules');
    try {
      automod.setEnabled(guild.id, true);
      if (setting(guild.id, 'modules.automod', null) === null) setSetting(guild.id, 'modules.automod', true);
      report.applied.push('AutoMod enabled with its safe default rules.');
    } catch (error) { report.warnings.push(`AutoMod setup failed: ${error.message}`); }
  } else report.skipped.push('Existing AutoMod rules and enabled state were preserved.');

  if (setting(guild.id, 'modules.security', null) === null) apply('modules.security', true, 'Security monitoring enabled (alert-first defaults)');
  if (!db().prepare('SELECT guild_id FROM security_config WHERE guild_id = ?').get(guild.id)) {
    journalStep(runId, guild.id, 'Initializing security monitoring defaults');
    try { security.save(guild.id, {}); report.applied.push('Anti-raid and anti-nuke defaults initialized.'); }
    catch (error) { report.warnings.push(`Security defaults could not be initialized: ${error.message}`); }
  }
  if (setting(guild.id, 'welcome.enabled', null) === null) apply('welcome.enabled', true, 'Welcome messages enabled');

  // Keep global role permission bitfields and role hierarchy untouched. Access
  // is role-based; legacy EREBUS-created per-member denies are restored below
  // so a newly assigned staff role automatically inherits channel permissions.

  const retiredTicketEntries = await retireLegacyTicketEntryChannels(client, guild, plan, report, { runId });
  journalStep(runId, guild.id, 'Applying reviewed channel and ticket-category permission policies');
  await applyPermissionChanges(guild, plan, report, { runId });
  for (const entry of retiredTicketEntries) {
    const channel = guild.channels.cache.get(String(entry.channelId));
    if (textChannel(channel) && channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) === false) {
      clearSetting(guild.id, `ticket.categoryEntryChannels.${entry.ticketType}`);
      clearSetting(guild.id, `ticket.categoryEntryMessages.${entry.ticketType}`);
      report.applied.push(`Retired old public ${entry.ticketType} entry channel; it is now staff-only.`);
    } else {
      report.warnings.push(`Legacy ${entry.ticketType} entry channel could not be made staff-only; its ownership record was retained.`);
    }
  }

  // Every managed panel has a guild/key/message record. Sync edits that message; it does not repost on every setup run.
  for (const [key, item] of Object.entries(plan.channels)) {
    if (!panels.definitions[key] || panels.definitions[key].retired) continue;
    const channel = guild.channels.cache.get(String(item.id));
    if (!textChannel(channel)) continue;
    try {
      journalStep(runId, guild.id, `Syncing ${key} panel in #${channel.name}`, { panel: key, channelId: channel.id });
      panels.bind(guild.id, key, channel.id);
      const result = await withTimeout(panels.syncOne(client, guild.id, key, { force: true, repair: true, trigger: 'setup' }), PANEL_SYNC_TIMEOUT_MS, `${key} panel sync`);
      report.applied.push(`${key} panel in #${channel.name}: ${panels.explain(result)}.`);
    } catch (error) { report.warnings.push(`${key} panel could not sync: ${error.message}`); }
  }

  await verifyProvisionedSetup(client, guild, plan, report, { runId });
  return report;
}

function auditMessage(guildId) {
  const [run] = auditRuns(guildId, 1);
  if (!run) return ui.message([ui.card({
    eyebrow: 'EREBUS / SETUP AUDIT',
    title: 'No setup runs recorded',
    description: 'No `/setup all` preview or apply operation is stored for this server yet.',
    footer: 'READ-ONLY · NO SERVER CHANGES',
  })], { ephemeral: true });

  const report = run.report || { applied: [], warnings: [], skipped: [] };
  const legacyNote = (run.events || []).some((event) => event.event_type === 'legacy_imported')
    ? '\nThis run predates detailed journaling. EREBUS cannot reconstruct its individual steps; compare it with the Discord Audit Log before retrying.'
    : '';
  const eventLines = (run.events || []).slice(-12).map((event) => {
    const time = new Date(event.created_at).toISOString().slice(11, 19);
    return `• \`${time}\` **${event.event_type}** · ${event.step}`;
  }).join('\n') || '• No detailed events were recorded.';
  const applied = (report.applied || []).slice(-8).map((item) => `• ${item}`).join('\n') || '• None recorded.';
  const warnings = (report.warnings || []).slice(-6).map((item) => `• ${item}`).join('\n') || '• None recorded.';
  return ui.message([ui.card({
    eyebrow: 'EREBUS / SETUP AUDIT',
    title: `Latest setup: ${run.status}`,
    description: `Started ${new Date(run.created_at).toLocaleString()}\nLast step: ${run.last_step || 'No operation started'}${run.last_error ? `\nError: ${run.last_error}` : ''}${legacyNote}`,
    sections: [
      { title: 'EVENT TIMELINE', body: eventLines },
      { title: `RECORDED APPLIED · ${(report.applied || []).length}`, body: applied },
      { title: `WARNINGS · ${(report.warnings || []).length}`, body: warnings },
    ],
    footer: `RUN ${String(run.id).slice(0, 8)} · READ-ONLY AUDIT`,
    accent: run.status === 'failed' || run.status === 'applying' ? ui.COLORS.amber : ui.COLORS.silver,
  })], { ephemeral: true });
}

function resultMessage(report) {
  const compact = (items, empty) => items.length ? items.slice(0, 10).map((item) => `• ${item}`).join('\n') : empty;
  return ui.update([ui.card({
    eyebrow: 'EREBUS / SETUP COMPLETE',
    title: report.warnings.length || report.skipped.length ? 'Setup applied with notes' : 'Server setup applied',
    description: 'Ticket routing, private archive delivery, panels, channel-level access and approved custom role icons were reconciled. Role names, colors, global permissions and hierarchy were not rewritten.',
    sections: [
      { title: `APPLIED · ${report.applied.length}`, body: compact(report.applied, 'No changes were needed.') },
      { title: `WARNINGS · ${report.warnings.length}`, body: compact(report.warnings, 'No configuration or permission warnings.') },
      { title: `PRESERVED · ${report.skipped.length}`, body: compact(report.skipped, 'No existing settings needed separate preservation.') },
    ],
    footer: 'EREBUS / SERVER CONFIGURATION',
    accent: report.warnings.length ? ui.COLORS.amber : ui.COLORS.green,
  })]);
}

mod.button('setup', 'apply', async ({ interaction, args, client }) => {
  staffAccess.requireOwner(interaction);
  const row = loadPlan(args[0]);
  if (!row || row.guild_id !== interaction.guildId || row.actor_id !== interaction.user.id) {
    throw new UserError('This preview is not yours or no longer exists. Run `/setup all` again.');
  }
  if (row.status !== 'planned' || row.expires_at < Date.now()) {
    if (row.status === 'planned') markPlan(args[0], 'expired');
    throw new UserError('This preview has expired or was already used. Run `/setup all` for a fresh review.');
  }
  if (JSON.parse(row.plan).kind === 'staff-access') throw new UserError('Use the approval button on the staff access preview.');
  if (!claimPlan(args[0], interaction.guildId, interaction.user.id)) {
    throw new UserError('This setup preview has already been started, expired or used. Run `/setup all` for a fresh preview.');
  }
  await interaction.deferUpdate();
  recordSetupEvent(args[0], interaction.guildId, 'apply_started', 'Setup apply accepted', { actorId: interaction.user.id });
  try {
    const report = await applyPlan(client, interaction.guild, JSON.parse(row.plan), { runId: args[0] });
    markPlan(args[0], 'applied');
    await interaction.editReply(resultMessage(report));
  } catch (error) {
    markPlan(args[0], 'failed', error?.stack || error?.message || String(error));
    logger.error(`Setup apply failed for guild ${interaction.guildId}`, error);
    throw new UserError(`Setup stopped at: ${loadPlan(args[0])?.last_step || 'an unknown step'}. Run \`/setup audit\` before retrying. Error: ${String(error?.message || error).slice(0, 250)}`);
  }
});

mod.button('setup', 'cancel', async ({ interaction, args }) => {
  requireLevel(interaction.member, 'admin', undefined, interaction.guild);
  const row = loadPlan(args[0]);
  if (!row || row.guild_id !== interaction.guildId || row.actor_id !== interaction.user.id || row.status !== 'planned') {
    throw new UserError('This setup preview is no longer available.');
  }
  markPlan(args[0], 'cancelled');
  await interaction.update(ui.update([ui.card({
    eyebrow: 'EREBUS / SERVER SETUP',
    title: 'No changes made',
    description: 'The preview was dismissed. Your channels, role icons and settings remain unchanged.',
    footer: 'SAFE TO RUN AGAIN WHEN READY',
  })]));
});

module.exports = { buildPlan, savePlan, loadPlan, claimPlan, markPlan, auditRuns, auditMessage, applyPlan, applyManagedOverwrite, normalisePlan, roleStyle, pickChannel, pickTicketCategory, normalise, previewMessages, resultMessage, desiredPermissionTargets, conflictingRoleOverwriteIds, verifyProvisionedSetup };

module.exports.manifest = mod.manifest;
