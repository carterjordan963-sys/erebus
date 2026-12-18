'use strict';

/**
 * Control Center pages. Each builder reads live data from Discord and the
 * database and returns { description, sections, controls }.
 *
 * Rules every page follows:
 *   - a value that cannot be read is shown as "unavailable", never as zero;
 *   - every control performs a real action and re-checks authorization when
 *     used (see control.js); a control that cannot be used is not shown, and
 *     the page says why;
 *   - text written by members is escaped.
 */
const fs = require('node:fs');
const path = require('node:path');
const { PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const ui = require('../services/components');
const text = require('../ui/text');
const { cid } = require('../core/interactions');
const { db } = require('../db/connection');
const settings = require('../core/settings');
const authz = require('../security/authz');
const logger = require('../core/logger');

const DAY = 86_400_000;

const GROUPS = Object.freeze({
  systems: Object.freeze([
    ['moderation', 'Moderation'],
    ['automod', 'Auto moderation'],
    ['security', 'Security'],
    ['roles', 'Roles'],
    ['channels', 'Channels'],
    ['logging', 'Logging'],
    ['welcome', 'Welcome and onboarding'],
    ['verification', 'Verification'],
    ['tickets', 'Tickets'],
    ['applications', 'Applications'],
    ['reports', 'Reports and appeals'],
    ['automation', 'Automation'],
    ['community', 'Community'],
    ['leveling', 'Leveling and reputation'],
    ['giveaways', 'Giveaways'],
    ['suggestions', 'Suggestions'],
    ['events', 'Events'],
    ['utilities', 'Utilities'],
  ]),
  admin: Object.freeze([
    ['overview', 'Overview'],
    ['access', 'Access tiers'],
    ['owners', 'Owners and trust'],
    ['permissions', 'Permission audit'],
    ['analytics', 'Server analytics'],
    ['backups', 'Backups'],
    ['integrations', 'Integrations'],
    ['diagnostics', 'Diagnostics'],
    ['advanced', 'Advanced configuration'],
    ['panels', 'Managed panels'],
    ['rolepanels', 'Role panels'],
    ['templates', 'Message templates'],
    ['commands', 'Command registration'],
    ['modules', 'Module switches'],
  ]),
});
const SECTIONS = Object.freeze([...GROUPS.systems, ...GROUPS.admin]);
const SECTION_KEYS = new Set(SECTIONS.map(([key]) => key));
const labelOf = (key) => SECTIONS.find(([value]) => value === key)?.[1] || 'Control center';
const groupOf = (key) => (GROUPS.systems.some(([value]) => value === key) ? 'Server systems' : 'Administration');

/** Systems whose event handlers honour `modules.<key>`. */
const MODULES = Object.freeze([
  ['automod', 'Auto moderation', 'Message rules, spam and invite filtering'],
  ['security', 'Server security', 'Anti-raid and anti-nuke detection'],
  ['leveling', 'Leveling', 'Message and voice XP'],
  ['starboard', 'Starboard', 'Reaction highlights'],
  ['automation', 'Automation', 'Event-driven workflows'],
  ['tempvoice', 'Temporary voice', 'Join-to-create voice rooms'],
  ['custom', 'Custom commands', 'Custom commands and autoresponders'],
]);

/** Feature destinations. `owner` marks destinations only owners may change. */
const CHANNEL_FIELDS = Object.freeze([
  ['welcome', 'Welcome'],
  ['rules', 'Rules'],
  ['announcements', 'Announcements'],
  ['purchase', 'Purchase center'],
  ['general', 'General chat'],
  ['partyUp', 'Party up'],
  ['clips', 'Clip submissions'],
  ['giveaways', 'Giveaways'],
  ['suggestions', 'Suggestions'],
  ['vouches', 'Vouches'],
  ['partnerships', 'Partnership requests'],
  ['support', 'Support panel'],
  ['applications', 'Applications'],
  ['applicationReview', 'Application review'],
  ['appealReview', 'Appeal review'],
  ['vouchReview', 'Vouch review'],
  ['staff', 'Staff dashboard'],
  ['ticketTranscripts', 'Transcript archive', { owner: true }],
]);

const LOG_FIELDS = Object.freeze([
  ['default', 'Default (anything without its own route)'],
  ['member.join', 'Members joining'],
  ['member.leave', 'Members leaving'],
  ['member.roles', 'Role and timeout changes'],
  ['messages', 'Edited and deleted messages'],
  ['moderation', 'Moderation actions'],
  ['moderation.ban', 'Bans (overrides moderation)'],
  ['channels', 'Channel changes'],
  ['roles', 'Role changes'],
  ['ticket', 'Ticket activity'],
  ['giveaway', 'Giveaway activity'],
  ['security', 'Security incidents'],
]);

/* ------------------------------------------------------------ helpers */

function n(sql, ...args) {
  try {
    return Number(db().prepare(sql).get(...args)?.n ?? 0);
  } catch (error) {
    logger.debug(`Control center query failed: ${error.message}`);
    return null;
  }
}

function q(sql, ...args) {
  try {
    return db().prepare(sql).all(...args);
  } catch (error) {
    logger.debug(`Control center query failed: ${error.message}`);
    return null;
  }
}

function one(sql, ...args) {
  try {
    return db().prepare(sql).get(...args) || null;
  } catch (error) {
    logger.debug(`Control center query failed: ${error.message}`);
    return undefined;
  }
}

const num = (value) => (value === null || value === undefined ? 'unavailable' : Number(value).toLocaleString('en-US'));
const UNAVAILABLE = 'Unavailable: the database could not be read.';

function moduleOn(guildId, key) {
  return settings.get(guildId, `modules.${key}`, true) !== false;
}

function channelLine(guild, key) {
  const id = settings.get(guild.id, key, null);
  if (!id) return 'not set';
  return guild.channels.cache.has(String(id)) ? `<#${id}>` : `missing channel (${id})`;
}

function roleLine(guild, ids) {
  if (!ids?.length) return 'none';
  return ids.map((id) => (guild.roles.cache.has(String(id)) ? `<@&${id}>` : `missing role (${id})`)).join(', ');
}

function grouped(rows, label = (row) => row.status) {
  if (rows === null) return UNAVAILABLE;
  if (!rows.length) return 'None recorded.';
  return rows.map((row) => `${label(row)} · ${num(row.n)}`).join('\n');
}

function go(sid, key, label, style = 2) {
  return ui.button(cid('ctrl', 'go', sid, key), label, style);
}

function botMissing(guild, permissions) {
  const me = guild.members.me;
  if (!me) return ['EREBUS member not cached'];
  return permissions.filter((name) => !me.permissions.has(PermissionFlagsBits[name]));
}

function canManage(guild, role) {
  const me = guild.members.me;
  return Boolean(me && role && me.permissions.has(PermissionFlagsBits.ManageRoles) && me.roles.highest.position > role.position && !role.managed);
}

/* ------------------------------------------------------------- overview */

function attention(guild) {
  const issues = [];
  const map = authz.mapping(guild.id);
  if (!['staff', 'moderator', 'manager', 'admin'].some((tier) => map[tier].length)) {
    issues.push('No roles are mapped to the Staff, Moderator, Manager or Administrator tiers, so only owners can use staff tools. Open Access tiers.');
  }
  if (!settings.get(guild.id, 'roles.member', null)) issues.push('No automatic Member role is set. New members get no role on join (Roles page).');
  if (!settings.get(guild.id, 'logging.default', null)) issues.push('No default log channel is set (Logging page).');
  try {
    for (const problem of require('./logging').validateDestinations(guild).slice(0, 3)) {
      issues.push(`Log route ${problem.kind}: ${problem.problem}.`);
    }
  } catch (error) {
    issues.push(`Log routes could not be checked: ${error.message}`);
  }
  if (settings.get(guild.id, 'channels.support', null) && !settings.get(guild.id, 'ticket.categories.general', null)) {
    issues.push('Ticket queues have no private categories yet. Run `/setup all` to review routing.');
  }
  const missing = botMissing(guild, ['ManageRoles', 'ManageChannels', 'ViewAuditLog', 'ModerateMembers', 'ManageMessages']);
  if (missing.length) issues.push(`EREBUS is missing server permissions: ${missing.join(', ')}.`);
  const failing = n(`SELECT COUNT(*) AS n FROM panels WHERE guild_id = ? AND active = 1 AND status IN ('ACCESS_DENIED','DESTINATION_INVALID','PRIVACY_VALIDATION_FAILED','FAILED_PERMANENT','FAILED_RETRYABLE','MESSAGE_DELETED')`, guild.id);
  if (failing) issues.push(`${text.plural(failing, 'managed panel')} could not be published or updated (Managed panels page).`);
  const last = require('../core/registry').lastSync(guild.id);
  if (last && !last.ok) issues.push('The last command sync was incomplete, so some commands may be missing (Command registration page).');
  const failedJobs = n(`SELECT COUNT(*) AS n FROM jobs WHERE status = 'failed' AND (guild_id = ? OR guild_id IS NULL)`, guild.id);
  if (failedJobs) issues.push(`${text.plural(failedJobs, 'background job')} failed after retries (Diagnostics page).`);
  return issues;
}

function overview(ctx) {
  const { guild, client, sid } = ctx;
  const now = Date.now();
  const status = (() => { try { return require('../app/kernel').status(); } catch { return null; } })();
  const panelCounts = require('./diagnostics').panelCounts(guild.id);
  const panelLine = panelCounts === null
    ? 'unavailable'
    : Object.keys(panelCounts).length
      ? Object.entries(panelCounts).map(([state, count]) => `${count} ${state.toLowerCase().replace(/_/g, ' ')}`).join(' · ')
      : 'none bound';
  const latestIncident = one('SELECT kind, severity, created_at FROM security_incidents WHERE guild_id = ? ORDER BY id DESC LIMIT 1', guild.id);
  const jobs = (() => { try { return require('../core/jobs').stats(); } catch { return null; } })();
  const problems = require('./diagnostics').visibleProblems(guild.id, { botOwner: ctx.actor?.botOwner, limit: 50 });
  const on = MODULES.filter(([key]) => moduleOn(guild.id, key)).map(([, label]) => label);
  const off = MODULES.filter(([key]) => !moduleOn(guild.id, key)).map(([, label]) => label);
  const issues = attention(guild);

  return {
    description: 'A live view of EREBUS in this server. Choose a page below to configure a system or review what needs attention.',
    sections: [
      { title: 'Connection', body: text.facts([
        ['EREBUS', `${config.version} · gateway ${Math.round(client.ws.ping)} ms`],
        ['Up for', status ? text.duration(status.uptimeMs) : 'unavailable'],
        ['Database', status?.integrity ? (status.integrity.ok ? 'integrity check passed at start' : 'integrity problems at start — see Diagnostics') : 'not checked yet'],
      ]) },
      { title: 'Server', body: text.facts([
        ['Members', num(guild.memberCount)],
        ['Open tickets', num(n(`SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status IN ('open', 'closing')`, guild.id))],
        ['Pending applications', num(n(`SELECT COUNT(*) AS n FROM applications WHERE guild_id = ? AND status = 'pending'`, guild.id))],
        ['Active giveaways', num(n(`SELECT COUNT(*) AS n FROM giveaways WHERE guild_id = ? AND status = 'active'`, guild.id))],
      ]) },
      { title: 'Last 7 days', body: text.facts([
        ['Moderation cases', num(n('SELECT COUNT(*) AS n FROM cases WHERE guild_id = ? AND created_at > ?', guild.id, now - 7 * DAY))],
        ['Auto moderation actions', num(n('SELECT COUNT(*) AS n FROM automod_incidents WHERE guild_id = ? AND created_at > ?', guild.id, now - 7 * DAY))],
        ['Security incidents', `${num(n('SELECT COUNT(*) AS n FROM security_incidents WHERE guild_id = ? AND created_at > ?', guild.id, now - 7 * DAY))}${latestIncident ? ` · latest ${text.escape(latestIncident.kind)} (${latestIncident.severity}) ${text.relative(latestIncident.created_at)}` : ''}`],
      ]) },
      { title: 'Platform', body: text.facts([
        ['Automatic systems', `${on.length} of ${MODULES.length} on${off.length ? ` · paused: ${off.join(', ')}` : ''}`],
        ['Managed panels', panelLine],
        ['Background jobs', jobs ? `${jobs.counts.pending || 0} pending · ${jobs.counts.failed || 0} failed · ${jobs.overdue} overdue` : 'unavailable'],
        ['Warnings since start', problems.length ? `${problems.length} (Diagnostics page)` : 'none'],
      ]) },
      { title: issues.length ? 'Needs attention' : 'Configuration checks', body: issues.length ? text.bullets(issues.slice(0, 8)) : 'No configuration problems found by the current checks.' },
    ],
    controls: [ui.actionRow(
      go(sid, 'access', 'Access tiers'),
      go(sid, 'panels', 'Managed panels'),
      go(sid, 'diagnostics', 'Diagnostics'),
    )],
  };
}

/* -------------------------------------------------------- server systems */

function moderation({ guild }) {
  const now = Date.now();
  const byKind = q('SELECT kind, COUNT(*) AS n FROM cases WHERE guild_id = ? AND created_at > ? GROUP BY kind ORDER BY n DESC', guild.id, now - 30 * DAY);
  const recent = q('SELECT case_no, kind, user_id, created_at, status FROM cases WHERE guild_id = ? ORDER BY id DESC LIMIT 5', guild.id);
  const timed = n('SELECT COUNT(*) AS n FROM cases WHERE guild_id = ? AND active = 1 AND expires_at IS NOT NULL AND expires_at > ?', guild.id, now);
  const voided = n(`SELECT COUNT(*) AS n FROM cases WHERE guild_id = ? AND status = 'voided'`, guild.id);
  const ladder = q('SELECT warns, action, duration_ms FROM warn_escalation WHERE guild_id = ? ORDER BY warns', guild.id);
  return {
    description: 'Every moderation action is a numbered case. Destructive actions check Discord permissions and role hierarchy first.',
    sections: [
      { title: 'Cases in the last 30 days', body: grouped(byKind, (row) => row.kind) },
      { title: 'Latest cases', body: recent === null ? UNAVAILABLE : recent.length
        ? recent.map((row) => `#${row.case_no} ${row.kind} · <@${row.user_id}> · ${text.relative(row.created_at)}${row.status && row.status !== 'applied' ? ` · ${row.status}` : ''}`).join('\n')
        : 'No cases yet.' },
      { title: 'Timed actions and corrections', body: `${num(timed)} temporary bans or timeouts still running · ${num(voided)} voided cases` },
      { title: 'Warning escalation', body: ladder === null ? UNAVAILABLE : ladder.length
        ? ladder.map((row) => `${row.warns} warnings → ${row.action}${row.duration_ms ? ` for ${text.duration(row.duration_ms)}` : ''}`).join('\n')
        : 'No automatic escalation configured.' },
      { title: 'Commands', body: '`/moderation` warns, times out, kicks, bans, shows history and voids a mistaken case with a reason.' },
    ],
    controls: [],
  };
}

function automod({ guild }) {
  const now = Date.now();
  const row = one('SELECT * FROM automod_config WHERE guild_id = ?', guild.id);
  let rules = [];
  if (row) {
    try {
      const stored = JSON.parse(row.rules || '{}');
      const known = require('./automod').RULES;
      rules = Object.keys(known).filter((key) => ({ ...known[key], ...(stored[key] || {}) }).enabled);
    } catch {
      rules = null;
    }
  }
  const incidents = q('SELECT rule, COUNT(*) AS n FROM automod_incidents WHERE guild_id = ? AND created_at > ? GROUP BY rule ORDER BY n DESC', guild.id, now - 7 * DAY);
  const latest = q('SELECT rule, action, user_id, created_at FROM automod_incidents WHERE guild_id = ? ORDER BY id DESC LIMIT 3', guild.id);
  return {
    description: 'Message rules run before XP, automations and custom responses. A removed message triggers nothing else.',
    sections: [
      { title: 'State', body: text.facts([
        ['Module switch', moduleOn(guild.id, 'automod') ? 'on' : 'paused'],
        ['Rules engine', row === undefined ? 'unavailable' : row?.enabled ? 'enabled' : 'not enabled (`/automod`)'],
        ['Active rules', rules === null ? 'unavailable' : rules.length ? rules.join(', ') : 'none'],
      ]) },
      { title: 'Actions in the last 7 days', body: grouped(incidents, (item) => item.rule) },
      { title: 'Latest actions', body: latest === null ? UNAVAILABLE : latest.length
        ? latest.map((item) => `${item.rule} → ${item.action} · <@${item.user_id}> · ${text.relative(item.created_at)}`).join('\n')
        : 'None yet.' },
      { title: 'Configure', body: '`/automod` changes thresholds, exemptions, word and link lists and actions. Discord’s own AutoMod rules are never changed.' },
    ],
    controls: [],
  };
}

function security({ guild, sid }) {
  const now = Date.now();
  const sec = require('./security');
  const cfg = sec.config(guild.id);
  const panic = Boolean(cfg.panic);
  const locked = n('SELECT COUNT(*) AS n FROM lockdown_channels WHERE guild_id = ?', guild.id);
  const incidents = q('SELECT kind, severity, created_at FROM security_incidents WHERE guild_id = ? ORDER BY id DESC LIMIT 3', guild.id);
  const week = n('SELECT COUNT(*) AS n FROM security_incidents WHERE guild_id = ? AND created_at > ?', guild.id, now - 7 * DAY);
  const tier = sec.panicTier(guild.id);
  return {
    description: 'Detection is alert-first. Lockdown and recovery always show a preview and need confirmation.',
    sections: [
      { title: 'Protection', body: text.facts([
        ['Module switch', moduleOn(guild.id, 'security') ? 'on' : 'paused'],
        ['Anti-raid', cfg.antiraid ? `on · ${cfg.raid_threshold} joins in ${Math.round(cfg.raid_window_ms / 1000)} s → ${cfg.raid_action}` : 'off'],
        ['Anti-nuke', cfg.antinuke ? `on · ${cfg.nuke_threshold} destructive actions in ${Math.round(cfg.nuke_window_ms / 1000)} s` : 'off'],
        ['Quarantine role', cfg.quarantine_role ? roleLine(guild, [cfg.quarantine_role]) : 'not set'],
      ]) },
      { title: 'Lockdown', body: panic
        ? `**Active.** ${text.plural(locked ?? 0, 'channel')} recorded for exact restoration. Ending it needs the ${authz.LABELS[tier]} tier.`
        : `Not active. Starting it needs the ${authz.LABELS[tier]} tier; the server owner chooses this tier with \`/security config\`.` },
      { title: 'Incidents', body: incidents === null ? UNAVAILABLE : `${num(week)} in the last 7 days${incidents.length ? `\n${incidents.map((row) => `${text.escape(row.kind)} · ${row.severity} · ${text.relative(row.created_at)}`).join('\n')}` : ''}` },
    ],
    controls: [ui.actionRow(panic
      ? ui.button(cid('ctrl', 'recover', sid), 'Preview ending the lockdown', 3)
      : ui.button(cid('ctrl', 'panic', sid), 'Preview a lockdown', 4),
    go(sid, 'owners', 'Trusted accounts'))],
  };
}

function roles({ guild, sid }) {
  const memberId = settings.get(guild.id, 'roles.member', null);
  const memberRole = memberId ? guild.roles.cache.get(String(memberId)) : null;
  const tempActive = n(`SELECT COUNT(*) AS n FROM temp_roles WHERE guild_id = ? AND status = 'active'`, guild.id);
  const nextExpiry = one(`SELECT expires_at FROM temp_roles WHERE guild_id = ? AND status = 'active' ORDER BY expires_at LIMIT 1`, guild.id);
  const menus = n('SELECT COUNT(*) AS n FROM role_menus WHERE guild_id = ? AND active = 1', guild.id);
  let memberText = 'Not set. Choose it below; EREBUS then gives it to everyone who joins.';
  if (memberId && !memberRole) memberText = `The saved role (${memberId}) no longer exists. Choose a new one below.`;
  else if (memberRole) {
    memberText = canManage(guild, memberRole)
      ? `<@&${memberRole.id}> is given to everyone who joins. Members cannot claim or remove it themselves.`
      : `<@&${memberRole.id}> is set, but EREBUS cannot assign it: it needs Manage Roles and a role above <@&${memberRole.id}>.`;
  }
  return {
    description: 'Automatic and self-service roles. Staff access is managed on the Access tiers page.',
    sections: [
      { title: 'Member role', body: memberText },
      { title: 'Temporary roles', body: `${num(tempActive)} active${nextExpiry?.expires_at ? ` · next removal ${text.relative(nextExpiry.expires_at)}` : ''}. Use \`/temprole\`.` },
      { title: 'Role panels', body: `${num(menus)} active. Manage them with \`/rolepanel\`.` },
    ],
    controls: [
      ui.actionRow(ui.roleSelect(cid('ctrl', 'setMember', sid), 'Choose the automatic Member role', { minValues: 1, maxValues: 1, defaults: memberRole ? [memberRole.id] : [] })),
      ui.actionRow(go(sid, 'access', 'Access tiers'), go(sid, 'rolepanels', 'Role panels')),
    ],
  };
}

function channels({ guild, sid }) {
  return {
    description: 'Bind each feature to a channel that already exists. Nothing is created, moved, renamed or deleted from here.',
    sections: [{ title: 'Destinations', body: CHANNEL_FIELDS.map(([key, label]) => `**${label}** · ${channelLine(guild, `channels.${key}`)}`).join('\n') }],
    controls: [ui.actionRow(ui.select(cid('ctrl', 'chooseChannel', sid), 'Change a destination', CHANNEL_FIELDS.map(([value, label, flags]) => ({
      label, value, ...(flags?.owner ? { description: 'Owner tier · must be private' } : {}),
    }))))],
  };
}

function logging({ guild, sid }) {
  let problems = [];
  try {
    problems = require('./logging').validateDestinations(guild);
  } catch (error) {
    problems = [{ kind: 'all', problem: `could not be checked: ${error.message}` }];
  }
  return {
    description: 'Each kind of event can go to its own channel; anything without a route goes to the default channel. Log channels must be private.',
    sections: [
      { title: 'Routes', body: LOG_FIELDS.map(([key, label]) => `**${label}** · ${channelLine(guild, `logging.${key}`)}`).join('\n') },
      { title: problems.length ? 'Problems' : 'Checks', body: problems.length
        ? problems.map((item) => `${item.kind}: ${item.problem}`).join('\n')
        : 'Every configured log channel exists, is private and accepts EREBUS messages.' },
    ],
    controls: [ui.actionRow(ui.select(cid('ctrl', 'chooseLog', sid), 'Change a log route', LOG_FIELDS.map(([value, label]) => ({ label: label.slice(0, 100), value }))))],
  };
}

function welcome({ guild }) {
  const on = settings.get(guild.id, 'welcome.enabled', true) !== false;
  const delivered = n(`SELECT COUNT(*) AS n FROM welcome_deliveries WHERE guild_id = ? AND created_at > ?`, guild.id, Date.now() - 7 * DAY);
  return {
    description: 'New members are greeted in the welcome channel. EREBUS never sends automatic welcome DMs.',
    sections: [
      { title: 'Delivery', body: text.facts([
        ['Channel', channelLine(guild, 'channels.welcome')],
        ['Automatic greetings', on ? 'on' : 'paused (settings kept)'],
        ['Greetings sent in 7 days', num(delivered)],
        ['Member role on join', settings.get(guild.id, 'roles.member', null) ? roleLine(guild, [settings.get(guild.id, 'roles.member', null)]) : 'not set'],
      ]) },
      { title: 'Configure', body: '`/welcome channel` · `/welcome message` · `/welcome test` · `/welcome toggle` · `/welcome settings`' },
    ],
    controls: [],
  };
}

const VERIFICATION_LEVELS = ['None', 'Low (verified email)', 'Medium (registered 5+ minutes)', 'High (member 10+ minutes)', 'Highest (verified phone)'];

function verification({ guild, sid }) {
  const memberId = settings.get(guild.id, 'roles.member', null);
  const legacy = n('SELECT COUNT(*) AS n FROM verifications WHERE guild_id = ?', guild.id);
  const screening = Array.isArray(guild.features) && guild.features.includes('MEMBER_VERIFICATION_GATE_ENABLED');
  return {
    description: 'Discord’s verification level and rules screening protect the door. EREBUS then gives the Member role automatically.',
    sections: [
      { title: 'Discord settings', body: text.facts([
        ['Verification level', VERIFICATION_LEVELS[guild.verificationLevel] || `level ${guild.verificationLevel}`],
        ['Rules screening', screening ? 'on' : 'off'],
      ]) },
      { title: 'EREBUS', body: text.facts([
        ['Member role on join', memberId ? roleLine(guild, [memberId]) : 'not set'],
        ['Records from the retired verify button', num(legacy)],
      ]) },
      { title: 'Notes', body: 'The 5.x “Verify” button no longer grants roles; pressing an old one explains that access is automatic. Change Discord’s settings in Server Settings → Safety Setup.' },
    ],
    controls: [ui.actionRow(go(sid, 'roles', 'Member role'))],
  };
}

async function tickets({ guild }) {
  const ticketSystem = require('./tickets');
  const byStatus = q('SELECT status, COUNT(*) AS n FROM tickets WHERE guild_id = ? GROUP BY status', guild.id);
  const openByCategory = q(`SELECT category, COUNT(*) AS n FROM tickets WHERE guild_id = ? AND status IN ('open', 'closing') GROUP BY category ORDER BY n DESC`, guild.id);
  const response = one(`SELECT AVG(first_response_at - created_at) AS avg, COUNT(*) AS n FROM tickets WHERE guild_id = ? AND first_response_at IS NOT NULL AND created_at > ?`, guild.id, Date.now() - 30 * DAY);
  let archiveText;
  try {
    const archive = await ticketSystem.ticketArchive(guild);
    if (!archive) archiveText = 'No transcript archive is set. Tickets cannot close until one is (Channels page, owner tier).';
    else {
      const readiness = ticketSystem.archiveReadiness(guild, archive);
      archiveText = readiness.ready
        ? `<#${archive.id}> is private and writable. Transcripts are saved there before any ticket is deleted.`
        : `<#${archive.id}> is not ready, so tickets stay open:\n${text.bullets(require('../panels/privacy').describe(readiness))}`;
    }
  } catch (error) {
    archiveText = `Could not be checked: ${error.message}`;
  }
  const inactivity = ticketSystem.inactivityConfig(guild.id);
  return {
    description: 'Private ticket channels with claiming, notes, priorities, response targets, transcripts and inactivity closing.',
    sections: [
      { title: 'Queue', body: `${grouped(byStatus)}${openByCategory?.length ? `\nOpen by type: ${openByCategory.map((row) => `${row.category} ${row.n}`).join(' · ')}` : ''}` },
      { title: 'First response (30 days)', body: response === undefined ? UNAVAILABLE : response?.n ? `${text.duration(response.avg)} on average across ${text.plural(response.n, 'ticket')}` : 'No answered tickets in the last 30 days.' },
      { title: 'Transcript archive', body: archiveText },
      { title: 'Inactivity', body: inactivity.enabled
        ? `Warn after ${inactivity.warningHours} h of quiet, close ${inactivity.closeHours} h later (transcript first). Change with \`/ticket inactivity\`.`
        : 'Off. Turn it on with `/ticket inactivity`.' },
    ],
    controls: [],
  };
}

function applications({ guild }) {
  const byKind = q(`SELECT kind, status, COUNT(*) AS n FROM applications WHERE guild_id = ? GROUP BY kind, status ORDER BY kind`, guild.id);
  const oldest = one(`SELECT created_at FROM applications WHERE guild_id = ? AND status = 'pending' ORDER BY created_at LIMIT 1`, guild.id);
  const forms = require('./applications').FORMS;
  return {
    description: 'Forms members fill in from the applications panel. Each decision is recorded with who made it.',
    sections: [
      { title: 'Submissions', body: byKind === null ? UNAVAILABLE : byKind.length
        ? byKind.map((row) => `${forms[row.kind]?.label || row.kind} · ${row.status} · ${row.n}`).join('\n')
        : 'No applications yet.' },
      { title: 'Waiting', body: oldest === undefined ? UNAVAILABLE : oldest ? `Oldest pending application arrived ${text.relative(oldest.created_at)}.` : 'Nothing is waiting for review.' },
      { title: 'Review destinations', body: Object.entries(forms).map(([kind, form]) => `**${form.label}** · ${channelLine(guild, `channels.${form.reviewChannel}`)} · decided by ${authz.LABELS[form.reviewTier]} tier`).join('\n') },
    ],
    controls: [],
  };
}

function reports({ guild, sid }) {
  const openReports = q(`SELECT id, opener_id, subject, created_at FROM tickets WHERE guild_id = ? AND category = 'report' AND status IN ('open', 'closing') ORDER BY created_at LIMIT 5`, guild.id);
  const appeals = q(`SELECT status, COUNT(*) AS n FROM applications WHERE guild_id = ? AND kind = 'appeal' GROUP BY status`, guild.id);
  return {
    description: 'Reports open a private ticket in the report queue; appeals are a form reviewed by moderators.',
    sections: [
      { title: 'Open reports', body: openReports === null ? UNAVAILABLE : openReports.length
        ? openReports.map((row) => `Ticket #${row.id} · <@${row.opener_id}> · ${text.escape(text.truncate(row.subject || 'no subject', 60))} · ${text.relative(row.created_at)}`).join('\n')
        : 'No open reports.' },
      { title: 'Report queue', body: `Private category: ${channelLine(guild, 'ticket.categories.report')}` },
      { title: 'Appeals', body: `${grouped(appeals)}\nReview channel: ${channelLine(guild, 'channels.appealReview')}${settings.get(guild.id, 'channels.appealReview', null) ? '' : ' (falls back to the application review channel)'}` },
    ],
    controls: [ui.actionRow(go(sid, 'channels', 'Set the appeal review channel'))],
  };
}

function automation({ guild }) {
  const flows = q('SELECT name, trigger, enabled, runs FROM automations WHERE guild_id = ? ORDER BY name LIMIT 15', guild.id);
  const day = n(`SELECT COUNT(*) AS n FROM automation_runs r JOIN automations a ON a.id = r.automation_id WHERE a.guild_id = ? AND r.created_at > ?`, guild.id, Date.now() - DAY);
  return {
    description: 'Event-driven workflows: when something happens, check conditions, then act.',
    sections: [
      { title: 'Workflows', body: flows === null ? UNAVAILABLE : flows.length
        ? flows.map((row) => `**${text.escape(row.name)}** · ${row.trigger} · ${row.enabled ? 'on' : 'off'} · ${row.runs} runs`).join('\n')
        : 'No workflows yet. Create one with `/automation`.' },
      { title: 'Activity', body: `${moduleOn(guild.id, 'automation') ? 'Running' : 'Paused by the module switch'} · ${num(day)} runs in the last 24 hours` },
    ],
    controls: [],
  };
}

function community({ guild }) {
  const vouches = one(`SELECT COUNT(*) AS n, AVG(rating) AS avg FROM vouches WHERE guild_id = ? AND status = 'approved' AND rating BETWEEN 1 AND 5`, guild.id);
  const pendingVouches = n(`SELECT COUNT(*) AS n FROM vouches WHERE guild_id = ? AND status = 'pending'`, guild.id);
  const clips = q('SELECT status, COUNT(*) AS n FROM clips WHERE guild_id = ? GROUP BY status', guild.id);
  const polls = n('SELECT COUNT(*) AS n FROM polls WHERE guild_id = ? AND closed = 0', guild.id);
  const star = one('SELECT channel_id, threshold, enabled FROM starboard_config WHERE guild_id = ?', guild.id);
  const starred = n('SELECT COUNT(*) AS n FROM starboard_entries WHERE guild_id = ?', guild.id);
  const voice = n('SELECT COUNT(*) AS n FROM temp_voice WHERE guild_id = ?', guild.id);
  return {
    description: 'Member-facing systems: vouches, clips, polls, starboard and temporary voice rooms.',
    sections: [
      { title: 'Vouches', body: vouches === undefined ? UNAVAILABLE : `${num(vouches?.n)} published${vouches?.n ? ` · average ${text.stars(vouches.avg)} ${Number(vouches.avg).toFixed(1)}` : ''} · ${num(pendingVouches)} waiting for review` },
      { title: 'Clips', body: grouped(clips) },
      { title: 'Polls and starboard', body: `${num(polls)} open polls · starboard ${star?.enabled && star?.channel_id ? `on in <#${star.channel_id}> at ${star.threshold} reactions` : 'not set up'} · ${num(starred)} highlighted messages` },
      { title: 'Temporary voice', body: `${num(voice)} rooms open now · module ${moduleOn(guild.id, 'tempvoice') ? 'on' : 'paused'}` },
    ],
    controls: [],
  };
}

function leveling({ guild }) {
  const cfg = one('SELECT * FROM level_config WHERE guild_id = ?', guild.id);
  const rewards = q('SELECT level, role_id FROM level_rewards WHERE guild_id = ? ORDER BY level', guild.id);
  const top = q('SELECT user_id, level, xp FROM member_levels WHERE guild_id = ? ORDER BY xp DESC LIMIT 5', guild.id);
  const reputation = q(`SELECT target_id, COUNT(*) AS n, AVG(rating) AS avg FROM vouches WHERE guild_id = ? AND status = 'approved' AND rating BETWEEN 1 AND 5 GROUP BY target_id ORDER BY n DESC, avg DESC LIMIT 5`, guild.id);
  return {
    description: 'Experience from messages and voice time, level rewards, and reputation from approved vouches.',
    sections: [
      { title: 'Experience', body: cfg === undefined ? UNAVAILABLE : text.facts([
        ['Leveling', cfg?.enabled ? 'enabled' : 'not enabled (`/level config`)'],
        ['Module switch', moduleOn(guild.id, 'leveling') ? 'on' : 'paused'],
        ['Per message', cfg ? `${cfg.message_xp} XP · ${Math.round(cfg.message_cooldown / 1000)} s cooldown` : 'defaults'],
        ['Per voice minute', cfg ? `${cfg.voice_xp} XP` : 'defaults'],
      ]) },
      { title: 'Rewards', body: rewards === null ? UNAVAILABLE : rewards.length ? rewards.map((row) => `Level ${row.level} → ${roleLine(guild, [row.role_id])}`).join('\n') : 'No level rewards.' },
      { title: 'Top members', body: top === null ? UNAVAILABLE : top.length ? top.map((row, index) => `${index + 1}. <@${row.user_id}> · level ${row.level} · ${num(row.xp)} XP`).join('\n') : 'Nobody has earned XP yet.' },
      { title: 'Reputation', body: reputation === null ? UNAVAILABLE : reputation.length
        ? reputation.map((row) => `<@${row.target_id}> · ${text.plural(row.n, 'vouch', 'vouches')} · ${text.stars(row.avg)}`).join('\n')
        : 'No approved vouches yet.' },
    ],
    controls: [],
  };
}

function giveaways({ guild }) {
  const active = q(`SELECT g.id, g.prize, g.ends_at, g.winners, (SELECT COUNT(*) FROM giveaway_entries e WHERE e.giveaway_id = g.id) AS entries
    FROM giveaways g WHERE g.guild_id = ? AND g.status = 'active' ORDER BY g.ends_at LIMIT 8`, guild.id);
  const ended = n(`SELECT COUNT(*) AS n FROM giveaways WHERE guild_id = ? AND status != 'active' AND ends_at > ?`, guild.id, Date.now() - 30 * DAY);
  return {
    description: 'Giveaways draw winners automatically when they end, even after a restart.',
    sections: [
      { title: 'Running', body: active === null ? UNAVAILABLE : active.length
        ? active.map((row) => `#${row.id} ${text.escape(text.truncate(row.prize, 60))} · ${text.plural(row.entries, 'entry', 'entries')} · ${text.plural(row.winners, 'winner')} · ends ${text.relative(row.ends_at)}`).join('\n')
        : 'No giveaways running.' },
      { title: 'Last 30 days', body: `${num(ended)} ended` },
      { title: 'Channel', body: channelLine(guild, 'channels.giveaways') },
    ],
    controls: [],
  };
}

function suggestions({ guild }) {
  const byStatus = q('SELECT status, COUNT(*) AS n FROM suggestions WHERE guild_id = ? GROUP BY status', guild.id);
  const waiting = q(`SELECT id, title, created_at FROM suggestions WHERE guild_id = ? AND status = 'pending' ORDER BY id LIMIT 3`, guild.id);
  return {
    description: 'Members suggest ideas, vote on them, and staff respond.',
    sections: [
      { title: 'Status', body: grouped(byStatus) },
      { title: 'Oldest waiting', body: waiting === null ? UNAVAILABLE : waiting.length
        ? waiting.map((row) => `#${row.id} ${text.escape(text.truncate(row.title || 'untitled', 70))} · ${text.relative(row.created_at)}`).join('\n')
        : 'Nothing is waiting.' },
      { title: 'Channel', body: channelLine(guild, 'channels.suggestions') },
    ],
    controls: [],
  };
}

async function events({ guild }) {
  let body;
  try {
    const list = await guild.scheduledEvents.fetch({ withUserCount: true });
    const upcoming = [...list.values()].filter((event) => [1, 2].includes(event.status))
      .sort((a, b) => a.scheduledStartTimestamp - b.scheduledStartTimestamp).slice(0, 8);
    body = upcoming.length
      ? upcoming.map((event) => `**${text.escape(text.truncate(event.name, 80))}** · ${event.status === 2 ? 'happening now' : text.relative(event.scheduledStartTimestamp)} · ${text.plural(event.userCount ?? 0, 'person', 'people')} interested${event.channelId ? ` · <#${event.channelId}>` : ''}`).join('\n')
      : 'No scheduled events.';
  } catch (error) {
    body = `Unavailable: Discord did not return the event list (${error.message}).`;
  }
  return {
    description: 'Discord scheduled events in this server, read live from Discord.',
    sections: [
      { title: 'Upcoming', body },
      { title: 'How to use', body: 'Create and edit events from Discord’s Events menu. Promote one with `/announce`, and members can set their own `/reminder`.' },
    ],
    controls: [],
  };
}

function utilities({ guild }) {
  const reminders = one(`SELECT COUNT(*) AS n, MIN(run_at) AS next FROM reminders WHERE guild_id = ? AND status = 'pending'`, guild.id);
  const custom = n('SELECT COUNT(*) AS n FROM custom_commands WHERE guild_id = ?', guild.id);
  const responders = n('SELECT COUNT(*) AS n FROM autoresponders WHERE guild_id = ?', guild.id);
  const batch = one('SELECT status, total, applied, created_at FROM nickname_batches WHERE guild_id = ? ORDER BY id DESC LIMIT 1', guild.id);
  const templates = n('SELECT COUNT(*) AS n FROM message_templates WHERE guild_id = ?', guild.id);
  return {
    description: 'Everyday tools: reminders, custom commands, autoresponders, templates and nickname clean-up.',
    sections: [
      { title: 'In use', body: text.facts([
        ['Reminders pending', reminders === undefined ? 'unavailable' : `${num(reminders?.n)}${reminders?.next ? ` · next ${text.relative(reminders.next)}` : ''}`],
        ['Custom commands', num(custom)],
        ['Autoresponders', num(responders)],
        ['Message templates', num(templates)],
        ['Last nickname clean-up', batch === undefined ? 'unavailable' : batch ? `${batch.status} · ${batch.applied}/${batch.total} renamed · ${text.relative(batch.created_at)}` : 'never run'],
      ]) },
      { title: 'Commands', body: '`/reminder` · `/custom` · `/template` · `/poll` · `/rename` · `/announce`' },
    ],
    controls: [],
  };
}

/* ---------------------------------------------------------- administration */

function access({ guild, sid }) {
  const map = authz.mapping(guild.id);
  const converted = settings.get(guild.id, 'authz.legacyMigrated', null);
  const sections = [
    { title: 'Role mappings', body: ['owner', 'admin', 'manager', 'moderator', 'staff'].map((tier) => `**${authz.LABELS[tier]}** · ${roleLine(guild, map[tier])}`).join('\n') },
  ];
  if (converted?.added) {
    const added = Object.entries(converted.added).filter(([, ids]) => ids.length);
    sections.push({ title: 'Converted from 5.x', body: added.length
      ? `${added.map(([tier, ids]) => `${authz.LABELS[tier]}: ${roleLine(guild, ids)}`).join('\n')}\n-# These roles had access in 5.x, by name or through Discord’s Administrator permission, and were mapped by ID ${text.relative(converted.at)}. Remove any you do not want.`
      : `No roles needed converting (${text.relative(converted.at)}).` });
  }
  sections.push({ title: 'How access works', body: 'Tiers come only from these mappings, the server owner and bot owners. Role names and Discord’s Administrator permission grant nothing on their own. You can change tiers below your own; only the server owner changes the Owner tier. `/access explain` shows any member’s tier and why.' });
  return {
    description: 'Who can use which EREBUS controls.',
    sections,
    controls: [ui.actionRow(ui.select(cid('ctrl', 'tierPick', sid), 'Edit the roles of a tier', ['owner', 'admin', 'manager', 'moderator', 'staff']
      .map((tier) => ({ label: `${authz.LABELS[tier]} roles`, value: tier }))))],
  };
}

function owners({ guild }) {
  const trusted = q('SELECT user_id, added_by, created_at, note FROM trusted_users WHERE guild_id = ? ORDER BY created_at', guild.id);
  const sec = require('./security');
  return {
    description: 'Identities with owner access, and accounts that anti-nuke containment never acts on.',
    sections: [
      { title: 'Owner access', body: text.facts([
        ['Server owner', `<@${guild.ownerId}>`],
        ['Bot owners', `${config.ownerIds.length} (${config.ownerSource === 'DISCORD_OWNER_IDS' ? 'from DISCORD_OWNER_IDS' : 'from the Discord application'}) · they have owner access in every server`],
        ['Owner-tier roles', roleLine(guild, authz.roleIds(guild.id, 'owner'))],
        ['Lockdown needs', `${authz.LABELS[sec.panicTier(guild.id)]} tier or higher`],
      ]) },
      { title: 'Trusted accounts', body: trusted === null ? UNAVAILABLE : trusted.length
        ? trusted.map((row) => `<@${row.user_id}> · added by <@${row.added_by}> ${text.relative(row.created_at)}${row.note ? ` · ${text.escape(row.note)}` : ''}`).join('\n')
        : 'None. The server owner can add co-owners with `/security trust-add`.' },
    ],
    controls: [],
  };
}

function permissions({ guild }) {
  const report = require('../services/serverAudit').auditGuild(guild, { config: {}, enabled: {} });
  const sensitive = report.roles.dangerous.slice(0, 10);
  return {
    description: 'Read-only review of roles and EREBUS’s own permissions. Nothing is changed from this page.',
    sections: [
      { title: 'Footprint', body: `${num(report.roles.total)} roles · ${num(report.channels.total)} channels · ${report.roles.dangerous.length} roles with sensitive permissions · ${report.roles.duplicates.length} duplicate role names · ${report.channels.duplicates.length} duplicate channel names` },
      { title: 'Roles with sensitive permissions', body: sensitive.length ? sensitive.map((role) => `**${text.escape(role.name)}** · ${role.permissions.join(', ')}`).join('\n') : 'None outside bot-managed roles.' },
      { title: 'EREBUS permissions', body: report.botPermissions.available
        ? (report.botPermissions.missing.length ? `Missing: ${report.botPermissions.missing.join(', ')}` : 'EREBUS has every permission it uses.')
        : 'Unavailable: EREBUS’s member is not cached yet.' },
      ...(report.recommendations.length ? [{ title: 'Recommendations', body: text.bullets(report.recommendations.slice(0, 6).map((item) => item.message)) }] : []),
    ],
    controls: [],
  };
}

function analytics({ guild }) {
  const now = Date.now();
  const window = (days) => now - days * DAY;
  const row = (label, sql, ...args) => [label, `${num(n(sql, guild.id, window(7), ...args))} · ${num(n(sql, guild.id, window(30), ...args))}`];
  const response = one(`SELECT AVG(first_response_at - created_at) AS avg FROM tickets WHERE guild_id = ? AND first_response_at IS NOT NULL AND created_at > ?`, guild.id, window(30));
  const satisfaction = one(`SELECT AVG(rating) AS avg, COUNT(*) AS n FROM ticket_feedback WHERE guild_id = ? AND created_at > ?`, guild.id, window(30));
  const messages = one('SELECT SUM(messages) AS messages, SUM(voice_minutes) AS voice, COUNT(*) AS members FROM member_levels WHERE guild_id = ?', guild.id);
  return {
    description: 'Counts EREBUS recorded itself. Each line shows the last 7 days · the last 30 days. Nothing here is estimated.',
    sections: [
      { title: 'Activity', body: text.facts([
        row('Tickets opened', 'SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND created_at > ?'),
        row('Tickets closed', `SELECT COUNT(*) AS n FROM tickets WHERE guild_id = ? AND closed_at > ?`),
        row('Moderation cases', 'SELECT COUNT(*) AS n FROM cases WHERE guild_id = ? AND created_at > ?'),
        row('Applications', 'SELECT COUNT(*) AS n FROM applications WHERE guild_id = ? AND created_at > ?'),
        row('Suggestions', 'SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ? AND created_at > ?'),
        row('Vouches', 'SELECT COUNT(*) AS n FROM vouches WHERE guild_id = ? AND created_at > ?'),
      ]) },
      { title: 'Support quality (30 days)', body: text.facts([
        ['Average first response', response === undefined ? 'unavailable' : response?.avg ? text.duration(response.avg) : 'no answered tickets'],
        ['Satisfaction', satisfaction === undefined ? 'unavailable' : satisfaction?.n ? `${text.stars(satisfaction.avg)} ${Number(satisfaction.avg).toFixed(1)} from ${text.plural(satisfaction.n, 'rating')}` : 'no ratings'],
      ]) },
      { title: 'Engagement since leveling began', body: messages === undefined ? UNAVAILABLE : `${num(messages?.messages || 0)} messages and ${num(messages?.voice || 0)} voice minutes from ${num(messages?.members || 0)} members (only counted while leveling is on).` },
    ],
    controls: [],
  };
}

function backups({ guild, sid }) {
  const files = listBackups();
  const snapshots = (() => { try { return require('./backups').list(guild.id, 3); } catch { return null; } })();
  return {
    description: 'Database backups protect all EREBUS data; server snapshots capture roles and channels for additive restore.',
    sections: [
      { title: 'Database backups', body: files === null
        ? 'Unavailable: the backup folder could not be read.'
        : files.length
          ? `${text.plural(files.length, 'backup')}. Latest ${files[0].name} · ${Math.round(files[0].size / 1024)} KB · ${text.relative(files[0].mtimeMs)}.`
          : 'None yet. One is made and verified automatically before every migration.' },
      { title: 'Server snapshots', body: snapshots === null ? UNAVAILABLE : snapshots.length
        ? snapshots.map((item) => `#${item.id} ${text.escape(item.name)} · ${item.role_count} roles · ${item.channel_count} channels · ${text.relative(item.created_at)}`).join('\n')
        : 'None yet. `/backup create` takes one.' },
      { title: 'Restore', body: 'Snapshot restore previews first and only adds what is missing. A database backup is restored by stopping EREBUS and replacing the database file (see the recovery guide).' },
    ],
    controls: [ui.actionRow(ui.button(cid('ctrl', 'dbBackup', sid), 'Back up the database now', 1))],
  };
}

async function integrations({ guild }) {
  const me = guild.members.me;
  let apps;
  if (!me?.permissions.has(PermissionFlagsBits.ManageGuild)) apps = 'Unavailable: EREBUS needs Manage Server to list integrations.';
  else {
    try {
      const list = await guild.fetchIntegrations();
      apps = list.size
        ? [...list.values()].slice(0, 10).map((item) => `${text.escape(item.name)} · ${item.type}${item.application?.bot ? ' · bot' : ''}`).join('\n')
        : 'No integrations installed.';
    } catch (error) {
      apps = `Unavailable: ${error.message}`;
    }
  }
  let hooks;
  if (!me?.permissions.has(PermissionFlagsBits.ManageWebhooks)) hooks = 'unavailable (EREBUS needs Manage Webhooks)';
  else {
    try {
      hooks = `${(await guild.fetchWebhooks()).size}`;
    } catch (error) {
      hooks = `unavailable (${error.message})`;
    }
  }
  const bots = [...guild.members.cache.values()].filter((member) => member.user.bot && member.id !== me?.id);
  const adminBots = bots.filter((member) => member.permissions.has(PermissionFlagsBits.Administrator));
  return {
    description: 'Apps and webhooks connected to this server. EREBUS itself connects to no outside services and stores no third-party credentials.',
    sections: [
      { title: 'Installed integrations', body: apps },
      { title: 'Other bots (cached)', body: bots.length
        ? `${bots.length} bots${adminBots.length ? ` · with Administrator: ${adminBots.slice(0, 8).map((member) => text.escape(member.user.username)).join(', ')}` : ' · none has Administrator'}`
        : 'No other bots cached.' },
      { title: 'Webhooks', body: `${hooks}. Webhooks can post as anyone; remove ones you do not recognise.` },
    ],
    controls: [],
  };
}

function diagnostics({ guild, client, actor }) {
  return {
    description: 'Live health of this EREBUS process. Process-wide problems are shown only to bot owners.',
    sections: require('./diagnostics').sections({ client, guild, botOwner: Boolean(actor?.botOwner) }),
    controls: [],
  };
}

const SECRET_KEY = /token|secret|password|passwd|webhook|api[-_.]?key|credential|payment\.(?:link|handle|account)/i;

function advanced({ guild, sid }) {
  const rows = q('SELECT key, updated_at FROM guild_settings WHERE guild_id = ? ORDER BY key', guild.id);
  const latest = one('SELECT id FROM migrations ORDER BY id DESC LIMIT 1');
  let body = UNAVAILABLE;
  if (rows) {
    const groups = new Map();
    for (const row of rows) {
      const prefix = row.key.split('.')[0];
      groups.set(prefix, (groups.get(prefix) || 0) + 1);
    }
    const lastChange = rows.reduce((max, row) => Math.max(max, Number(row.updated_at) || 0), 0);
    body = `${text.plural(rows.length, 'saved setting')}${lastChange ? ` · last change ${text.relative(lastChange)}` : ''}\n${[...groups.entries()].map(([prefix, count]) => `${prefix} · ${count}`).join(' · ')}`;
  }
  return {
    description: 'Raw configuration for experts. Changes are made through each system’s page or command so they are validated.',
    sections: [
      { title: 'Saved settings', body },
      { title: 'Platform', body: text.facts([
        ['Schema', latest?.id || 'unknown'],
        ['Command scope', config.commandScope],
        ['Panel reconcile interval', `${config.reconcileIntervalMinutes} minutes`],
        ['Banners on panels', settings.get(guild.id, 'design.banners', false) === true ? 'on' : 'off'],
      ]) },
      { title: 'Export', body: 'Download this server’s settings as JSON. Values that look like secrets are left out.' },
    ],
    controls: [ui.actionRow(ui.button(cid('ctrl', 'exportSettings', sid), 'Download settings', 2))],
  };
}

async function panelsPage({ guild, client, sid }) {
  const panels = require('../services/panels');
  let body;
  try {
    const report = await panels.audit(client, guild.id);
    const bound = report.filter((entry) => entry.status !== panels.STATUS.UNCONFIGURED);
    body = bound.length
      ? bound.map((entry) => `**${entry.key}** · ${entry.channelId ? `<#${entry.channelId}>` : 'no channel'} · ${panels.explain(entry.status)}${entry.error ? ` (${text.truncate(entry.error, 100)})` : ''}`).join('\n')
      : 'No panels are bound yet. Choose their channels on the Channels page or run `/panels setup`.';
  } catch (error) {
    body = `Unavailable: ${error.message}`;
  }
  return {
    description: 'Each panel is compared with its current design and live data. Updates edit the existing message and are read back to confirm.',
    sections: [{ title: 'Status', body }],
    controls: [ui.actionRow(ui.button(cid('ctrl', 'sync', sid), 'Update and repair panels', 1), go(sid, 'channels', 'Panel channels'))],
  };
}

function rolepanels({ guild }) {
  const menus = q(`SELECT m.menu_key, m.title, m.channel_id, m.mode, m.active, COUNT(o.role_id) AS options
    FROM role_menus m LEFT JOIN role_menu_options o ON o.menu_id = m.id WHERE m.guild_id = ? GROUP BY m.id ORDER BY m.menu_key`, guild.id);
  return {
    description: 'Self-assignable roles. Only ordinary roles below EREBUS with no moderation permissions can be offered.',
    sections: [{ title: 'Panels', body: menus === null ? UNAVAILABLE : menus.length
      ? menus.map((menu) => `**${text.escape(menu.menu_key)}** · ${text.escape(menu.title)} · ${text.plural(menu.options, 'role')} · ${menu.mode} · ${menu.channel_id ? `<#${menu.channel_id}>` : 'not published'}${menu.active ? '' : ' · disabled'}`).join('\n')
      : 'No role panels yet. Create one with `/rolepanel create`.' }],
    controls: [],
  };
}

function templates({ guild }) {
  const rows = q(`SELECT t.name, t.updated_at, COUNT(m.id) AS published FROM message_templates t
    LEFT JOIN managed_messages m ON m.template_id = t.id WHERE t.guild_id = ? GROUP BY t.id ORDER BY t.name`, guild.id);
  return {
    description: 'Messages written once and published or updated anywhere. Updating a template can refresh every copy.',
    sections: [{ title: 'Templates', body: rows === null ? UNAVAILABLE : rows.length
      ? rows.map((row) => `**${text.escape(row.name)}** · published ${row.published}× · edited ${text.relative(row.updated_at)}`).join('\n')
      : 'No templates yet. Create one with `/template create`.' }],
    controls: [],
  };
}

function commands({ guild, client, sid }) {
  return {
    description: 'Every loaded command is published, then read back from Discord to confirm it registered.',
    sections: require('./diagnostics').sections({ client, guild, detail: 'commands' }),
    controls: [ui.actionRow(ui.button(cid('ctrl', 'resync', sid), 'Sync commands now', 1))],
  };
}

function modules({ guild, sid }) {
  const buttons = MODULES.map(([key, label]) => ui.button(cid('ctrl', 'toggle', sid, key), `${label}: ${moduleOn(guild.id, key) ? 'on' : 'paused'}`, moduleOn(guild.id, key) ? 3 : 2));
  return {
    description: 'Pause or resume automatic processing. A switch keeps all settings and records; it changes no Discord permissions.',
    sections: [{ title: 'Switches', body: MODULES.map(([key, label, about]) => `**${label}** · ${moduleOn(guild.id, key) ? 'on' : 'paused'} · ${about}`).join('\n') }],
    controls: ui.rowsOfButtons(buttons, 3),
  };
}

/* ---------------------------------------------------------------- export */

function listBackups() {
  try {
    if (!fs.existsSync(config.backupDir)) return [];
    return fs.readdirSync(config.backupDir)
      .filter((name) => /\.(db|sqlite)$/i.test(name))
      .map((name) => {
        const stat = fs.statSync(path.join(config.backupDir, name));
        return { name, size: stat.size, mtimeMs: stat.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    return null;
  }
}

const BUILDERS = {
  overview, moderation, automod, security, roles, channels, logging, welcome, verification, tickets, applications, reports,
  automation, community, leveling, giveaways, suggestions, events, utilities, access, owners, permissions, analytics, backups,
  integrations, diagnostics, advanced, panels: panelsPage, rolepanels, templates, commands, modules,
};

/** Build one page. Unknown keys fall back to the overview. */
async function build(ctx, key) {
  const page = SECTION_KEYS.has(key) && BUILDERS[key] ? key : 'overview';
  const view = await BUILDERS[page](ctx);
  return { key: page, title: labelOf(page), group: groupOf(page), ...view };
}

module.exports = {
  GROUPS,
  SECTIONS,
  SECTION_KEYS,
  MODULES,
  CHANNEL_FIELDS,
  LOG_FIELDS,
  SECRET_KEY,
  build,
  attention,
  listBackups,
  labelOf,
  moduleOn,
};
