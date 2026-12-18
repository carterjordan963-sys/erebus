'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('automod');

const { PermissionFlagsBits } = require('discord.js');
const { db } = require('../db/connection');
const logger = require('../core/logger');
const embeds = require('../services/embeds');
const audit = require('../services/audit');
const moderation = require('./moderation');
const { setting, LEVELS, levelOf } = require('../services/permissions');

/**
 * EREBUS AutoMod.
 *
 * Detection is a pure function (`detect`) so every rule is unit-testable without
 * Discord. Enforcement (`onMessage`) wraps it with exemptions, one action per
 * message, an incident row, a log embed and, for warn/timeout, a real case.
 *
 * Sliding windows for spam and repeats live in memory on purpose: they describe
 * the last few seconds, and losing them in a restart costs nothing.
 */
const RULES = {
  invites: { label: 'Discord invites', on: true, action: 'delete' },
  phishing: { label: 'Phishing and scam links', on: true, action: 'timeout', timeout_ms: 3_600_000 },
  links: { label: 'All links (except allowed domains)', on: false, action: 'delete' },
  words: { label: 'Prohibited words', on: true, action: 'delete' },
  mentions: { label: 'Mass mentions', on: true, action: 'warn', limit: 6 },
  caps: { label: 'Excessive capitals', on: false, action: 'delete', limit: 70, min: 12 },
  emoji: { label: 'Emoji spam', on: false, action: 'delete', limit: 12 },
  spam: { label: 'Message flooding', on: true, action: 'timeout', limit: 6, window: 8, timeout_ms: 600_000 },
  repeat: { label: 'Repeated messages', on: true, action: 'warn', limit: 3, window: 45 },
  unicode: { label: 'Zalgo / unicode abuse', on: false, action: 'delete', limit: 8 },
  attachments: { label: 'Attachment flooding', on: false, action: 'delete', limit: 6 },
  stickers: { label: 'Sticker spam', on: false, action: 'delete', limit: 3 },
  newaccount: { label: 'Links from brand-new accounts', on: false, action: 'delete', limit: 3 },
};

// Highest severity first: one message gets one action.
const SEVERITY = ['phishing', 'invites', 'words', 'links', 'newaccount', 'mentions', 'spam', 'repeat', 'attachments', 'stickers', 'caps', 'emoji', 'unicode'];
const ACTIONS = ['log', 'delete', 'warn', 'timeout'];

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|gg|io|xyz|ru|tk|ml|ga|cf|gq|top|click|link|app|co|me|ly|to|cc|info|shop|site|online|live)\b(?:\/[^\s<>()]*)?/gi;
const INVITE_RE = /(?:discord\.gg|discord(?:app)?\.com\/invite|dsc\.gg|invite\.gg)\/[a-z0-9-]+/i;
const COMBINING_RE = /[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]/g;
const INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\u00ad]/g;
const EMOJI_RE = /<a?:\w+:\d+>|\p{Extended_Pictographic}/gu;

const SCAM_PATTERNS = [
  /free\s+nitro/i,
  /nitro\s+(?:gift|giveaway|for\s+free)/i,
  /steam\s*(?:gift|community)\S*\.\S+/i,
  /@everyone[^\n]{0,80}(?:airdrop|nitro|gift|giveaway)[^\n]{0,80}https?:/i,
  /(?:claim|get)\s+your\s+(?:free\s+)?(?:nft|airdrop|nitro)/i,
];
const LOOKALIKE_DOMAIN = /(?:d[i1l]sc[o0]rd|discrod|dlscord|d1scord)[a-z0-9-]*\.(?!com\b|gg\b|net\b)[a-z]{2,}|(?:discord|steam)[a-z-]*(?:nitro|gift|promo|drop|community)[a-z-]*\.[a-z]{2,}|steamcommunlty|steamcomrnunity/i;

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i', '+': 't' };

function parse(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function ensure(guildId) {
  db().prepare('INSERT OR IGNORE INTO automod_config (guild_id, updated_at) VALUES (?, ?)').run(guildId, Date.now());
}

function config(guildId) {
  ensure(guildId);
  const row = db().prepare('SELECT * FROM automod_config WHERE guild_id = ?').get(guildId);
  const stored = parse(row.rules, {});
  const rules = {};
  for (const [key, base] of Object.entries(RULES)) rules[key] = { ...base, ...(stored[key] || {}) };
  return {
    guildId,
    enabled: Boolean(row.enabled),
    rules,
    exemptRoles: parse(row.exempt_roles, []),
    exemptChannels: parse(row.exempt_channels, []),
    exemptUsers: parse(row.exempt_users, []),
    words: parse(row.banned_words, []),
    allowedDomains: parse(row.allowed_domains, []),
    blockedDomains: parse(row.blocked_domains, []),
    minAccountDays: row.min_account_days,
  };
}

function write(guildId, column, value) {
  ensure(guildId);
  db()
    .prepare(`UPDATE automod_config SET ${column} = ?, updated_at = ? WHERE guild_id = ?`)
    .run(typeof value === 'string' || typeof value === 'number' ? value : JSON.stringify(value), Date.now(), guildId);
}

function setEnabled(guildId, enabled) {
  write(guildId, 'enabled', enabled ? 1 : 0);
}

/** Only the overridden keys are stored, so default changes still reach old servers. */
function setRule(guildId, key, patch) {
  if (!RULES[key]) throw new Error(`Unknown AutoMod rule: ${key}`);
  if (patch.action && !ACTIONS.includes(patch.action)) throw new Error(`Unknown AutoMod action: ${patch.action}`);
  ensure(guildId);
  const row = db().prepare('SELECT rules FROM automod_config WHERE guild_id = ?').get(guildId);
  const stored = parse(row.rules, {});
  const clean = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined && value !== null));
  stored[key] = { ...(stored[key] || {}), ...clean };
  write(guildId, 'rules', stored);
  return config(guildId).rules[key];
}

const LISTS = {
  words: 'banned_words',
  allowed: 'allowed_domains',
  blocked: 'blocked_domains',
  roles: 'exempt_roles',
  channels: 'exempt_channels',
  users: 'exempt_users',
};

function listEdit(guildId, list, op, value) {
  const column = LISTS[list];
  if (!column) throw new Error(`Unknown list: ${list}`);
  ensure(guildId);
  const row = db().prepare(`SELECT ${column} AS v FROM automod_config WHERE guild_id = ?`).get(guildId);
  const items = parse(row.v, []);
  const normalised = list === 'allowed' || list === 'blocked' ? normaliseDomain(value) : String(value).trim().toLowerCase();
  if (!normalised) return items;
  const next = op === 'remove' ? items.filter((item) => item !== normalised) : [...new Set([...items, normalised])];
  if (next.length > 500) throw new Error('That list is full (500 entries).');
  write(guildId, column, next);
  return next;
}

function normaliseDomain(input) {
  const text = String(input || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
  return text.split(/[/?#]/)[0].replace(/:\d+$/, '');
}

// ---------------------------------------------------------------------------
// Detection helpers (pure)
// ---------------------------------------------------------------------------

/** Lowercase, strip invisible/combining characters, undo common leetspeak. */
function normaliseText(text) {
  let out = String(text || '').normalize('NFKD').replace(INVISIBLE_RE, '').replace(COMBINING_RE, '').toLowerCase();
  out = out.replace(/[0-9@$!+]/g, (char) => LEET[char] ?? char);
  // "f u c k" / "f.u.c.k" → "fuck": join runs of single characters split by separators.
  out = out.replace(/\b(?:[a-z][\s._\-*]){2,}[a-z]\b/g, (run) => run.replace(/[\s._\-*]/g, ''));
  return out;
}

function squeeze(text) {
  return text.replace(/(.)\1{2,}/g, '$1$1');
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Word-boundary match, so "class" never trips a filter that lists "ass". */
function matchWord(text, words) {
  if (!words.length) return null;
  const haystacks = [normaliseText(text)];
  haystacks.push(squeeze(haystacks[0]));
  for (const word of words) {
    const pattern = new RegExp(`(?<![a-z0-9])${escapeRegex(normaliseText(word))}(?![a-z0-9])`, 'i');
    if (haystacks.some((hay) => pattern.test(hay))) return word;
  }
  return null;
}

function extractDomains(text) {
  const domains = new Set();
  for (const match of String(text || '').matchAll(URL_RE)) {
    const raw = match[0].replace(/[.,;:!?]+$/, '');
    const domain = normaliseDomain(raw);
    if (domain.includes('.')) domains.add(domain);
  }
  return [...domains];
}

function domainMatches(domain, list) {
  return list.some((entry) => domain === entry || domain.endsWith(`.${entry}`));
}

function isSuspiciousDomain(domain) {
  if (/(^|\.)xn--/.test(domain)) return 'punycode domain';
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(domain)) return 'raw IP address';
  if (LOOKALIKE_DOMAIN.test(domain)) return 'lookalike of a well-known service';
  return null;
}

function emojiCount(text) {
  return (String(text || '').match(EMOJI_RE) || []).length;
}

function capsRatio(text) {
  const letters = String(text || '').replace(/[^\p{L}]/gu, '');
  if (!letters.length) return { letters: 0, percent: 0 };
  const upper = letters.replace(/[^\p{Lu}]/gu, '').length;
  return { letters: letters.length, percent: Math.round((upper / letters.length) * 100) };
}

// ---------------------------------------------------------------------------
// Sliding windows
// ---------------------------------------------------------------------------

const windows = new Map();
let sweeper = null;

function windowFor(guildId, userId) {
  const key = `${guildId}:${userId}`;
  let entry = windows.get(key);
  if (!entry) {
    entry = { events: [] };
    windows.set(key, entry);
    startSweeper();
  }
  return entry;
}

function prune(entry, now, keepMs) {
  entry.events = entry.events.filter((event) => now - event.at <= keepMs);
}

function sweep(now = Date.now()) {
  for (const [key, entry] of windows) {
    prune(entry, now, 120_000);
    if (!entry.events.length) windows.delete(key);
  }
  if (!windows.size && sweeper) {
    clearInterval(sweeper);
    sweeper = null;
  }
}

/**
 * The first tracked message starts the sweeper and it stops once no window
 * is left, so requiring AutoMod starts no timer.
 */
function startSweeper() {
  if (sweeper) return;
  sweeper = setInterval(sweep, 300_000);
  sweeper.unref?.();
}

function recordEvent(guildId, userId, event, now = Date.now()) {
  const entry = windowFor(guildId, userId);
  prune(entry, now, 120_000);
  entry.events.push({ ...event, at: now });
  return entry.events;
}

// ---------------------------------------------------------------------------
// detect(): message facts + config → violations
// ---------------------------------------------------------------------------

/**
 * @param {object} msg      {guildId, userId, content, mentions, attachments, stickers, accountAgeDays, messageId, now}
 * @param {object} cfg      result of config()
 * @returns {{rule: string, detail: string, purge?: string[]}[]}
 */
function detect(msg, cfg, now = msg.now ?? Date.now()) {
  const found = [];
  const rules = cfg.rules;
  const content = msg.content || '';
  const add = (rule, detail, extra = {}) => found.push({ rule, detail, ...extra });

  const domains = extractDomains(content);

  if (rules.invites.on && INVITE_RE.test(content)) add('invites', 'Discord invite link');

  if (rules.phishing.on) {
    const blocked = domains.find((domain) => domainMatches(domain, cfg.blockedDomains));
    if (blocked) add('phishing', `Blocked domain ${blocked}`);
    else {
      const suspicious = domains.map((domain) => [domain, isSuspiciousDomain(domain)]).find(([, why]) => why);
      if (suspicious) add('phishing', `${suspicious[0]} — ${suspicious[1]}`);
      else if (SCAM_PATTERNS.some((pattern) => pattern.test(content))) add('phishing', 'Known scam wording');
    }
  }

  if (rules.links.on) {
    const outside = domains.find((domain) => !domainMatches(domain, cfg.allowedDomains));
    if (outside && !INVITE_RE.test(content)) add('links', `Link to ${outside}`);
  }

  if (rules.newaccount.on && domains.length && cfg.minAccountDays > 0 && msg.accountAgeDays < cfg.minAccountDays) {
    const outside = domains.find((domain) => !domainMatches(domain, cfg.allowedDomains));
    if (outside) add('newaccount', `Account is ${Math.floor(msg.accountAgeDays)} day(s) old`);
  }

  if (rules.words.on) {
    const hit = matchWord(content, cfg.words);
    if (hit) add('words', 'Prohibited word');
  }

  if (rules.mentions.on && msg.mentions > rules.mentions.limit) add('mentions', `${msg.mentions} mentions`);

  if (rules.caps.on) {
    const { letters, percent } = capsRatio(content);
    if (letters >= rules.caps.min && percent >= rules.caps.limit) add('caps', `${percent}% capitals`);
  }

  if (rules.emoji.on && emojiCount(content) > rules.emoji.limit) add('emoji', `${emojiCount(content)} emoji`);

  if (rules.unicode.on) {
    const combining = (content.normalize('NFD').match(COMBINING_RE) || []).length;
    const invisible = (content.match(INVISIBLE_RE) || []).length;
    if (combining > rules.unicode.limit || invisible > rules.unicode.limit) add('unicode', 'Stacked or invisible characters');
  }

  if (rules.attachments.on && msg.attachments > rules.attachments.limit) add('attachments', `${msg.attachments} attachments`);
  if (rules.stickers.on && msg.stickers > rules.stickers.limit) add('stickers', `${msg.stickers} stickers`);

  const fingerprint = normaliseText(content).replace(/\s+/g, ' ').trim();
  const events = recordEvent(msg.guildId, msg.userId, { id: msg.messageId, fingerprint }, now);

  if (rules.spam.on) {
    const recent = events.filter((event) => now - event.at <= rules.spam.window * 1000);
    if (recent.length > rules.spam.limit) add('spam', `${recent.length} messages in ${rules.spam.window}s`, { purge: recent.map((e) => e.id).filter(Boolean) });
  }

  if (rules.repeat.on && fingerprint.length >= 4) {
    const same = events.filter((event) => now - event.at <= rules.repeat.window * 1000 && event.fingerprint === fingerprint);
    if (same.length >= rules.repeat.limit) add('repeat', `Same message ${same.length} times`, { purge: same.map((e) => e.id).filter(Boolean) });
  }

  return found.sort((a, b) => SEVERITY.indexOf(a.rule) - SEVERITY.indexOf(b.rule));
}

// ---------------------------------------------------------------------------
// Enforcement
// ---------------------------------------------------------------------------

function exempt(member, channelId, cfg, guild = null) {
  if (cfg.exemptUsers.includes(member.id)) return true;
  if (cfg.exemptChannels.includes(channelId)) return true;
  if (member.roles?.cache?.some((role) => cfg.exemptRoles.includes(role.id))) return true;
  // Staff and administrators are never filtered.
  if (levelOf(member, guild || member.guild) >= LEVELS.staff) return true;
  if (member.permissions?.has?.(PermissionFlagsBits.ManageMessages)) return true;
  return false;
}

function facts(message) {
  return {
    guildId: message.guild.id,
    userId: message.author.id,
    messageId: message.id,
    content: message.content,
    mentions: message.mentions.users.size + message.mentions.roles.size + (message.mentions.everyone ? 5 : 0),
    attachments: message.attachments.size,
    stickers: message.stickers.size,
    accountAgeDays: (Date.now() - message.author.createdTimestamp) / 86_400_000,
  };
}

function recordIncident({ guildId, userId, channelId, rule, action, detail, caseNo }) {
  db()
    .prepare(
      `INSERT INTO automod_incidents (guild_id, user_id, channel_id, rule, action, detail, case_no, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(guildId, userId, channelId ?? null, rule, action, String(detail || '').slice(0, 300), caseNo ?? null, Date.now());
}

function incidents(guildId, limit = 10) {
  return db().prepare('SELECT * FROM automod_incidents WHERE guild_id = ? ORDER BY id DESC LIMIT ?').all(guildId, limit);
}

function incidentStats(guildId, sinceMs = 7 * 86_400_000) {
  return db()
    .prepare('SELECT rule, COUNT(*) AS n FROM automod_incidents WHERE guild_id = ? AND created_at >= ? GROUP BY rule ORDER BY n DESC')
    .all(guildId, Date.now() - sinceMs);
}

async function onMessage(message) {
  if (!message.guild || message.author.bot || !message.member) return;
  if (setting(message.guild.id, 'modules.automod', true) === false) return;
  const cfg = config(message.guild.id);
  if (!cfg.enabled) return;
  if (exempt(message.member, message.channelId, cfg, message.guild)) return;

  const violations = detect(facts(message), cfg);
  if (!violations.length) return;
  const top = violations[0];
  const rule = cfg.rules[top.rule];
  const guild = message.guild;
  const client = message.client;
  const me = guild.members.me;

  let deleted = false;
  const canDelete = me && message.channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageMessages);
  if (rule.action !== 'log' && canDelete) {
    const ids = [...new Set([message.id, ...(top.purge || [])])];
    if (ids.length > 1) await message.channel.bulkDelete(ids, true).then(() => (deleted = true)).catch(() => {});
    if (!deleted) deleted = await message.delete().then(() => true).catch(() => false);
  }

  let caseNo = null;
  let applied = rule.action === 'log' ? 'logged' : deleted ? 'deleted' : 'detected';
  const reason = `AutoMod: ${RULES[top.rule].label} — ${top.detail}`;

  if (rule.action === 'warn') {
    caseNo = moderation.recordCase({ guildId: guild.id, kind: 'warn', userId: message.author.id, moderatorId: client.user.id, reason });
    await moderation.escalate(client, guild, message.member).catch((error) => logger.warn('AutoMod escalation failed', error));
    applied = deleted ? 'deleted + warned' : 'warned';
  } else if (rule.action === 'timeout') {
    caseNo = await moderation
      .systemAction({ client, guild, target: message.member, kind: 'timeout', reason, durationMs: rule.timeout_ms || 600_000, source: 'automod' })
      .catch((error) => {
        logger.warn('AutoMod timeout failed', error);
        return null;
      });
    applied = caseNo ? (deleted ? 'deleted + timed out' : 'timed out') : applied;
  }

  recordIncident({ guildId: guild.id, userId: message.author.id, channelId: message.channelId, rule: top.rule, action: applied, detail: top.detail, caseNo });

  await audit
    .emit(client, {
      guildId: guild.id,
      kind: 'automod',
      actorId: client.user.id,
      targetId: message.author.id,
      channelId: message.channelId,
      detail: { rule: top.rule, action: applied, detail: top.detail, caseNo },
      embed: embeds.log({
        title: 'AutoMod action',
        fields: [
          { name: 'Member', value: `<@${message.author.id}>`, inline: true },
          { name: 'Rule', value: RULES[top.rule].label, inline: true },
          { name: 'Action', value: applied, inline: true },
          { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
          caseNo ? { name: 'Case', value: `#${caseNo}`, inline: true } : null,
          { name: 'Why', value: top.detail },
        ],
      }),
    })
    .catch(() => {});

  if (deleted && message.channel.permissionsFor(me)?.has(PermissionFlagsBits.SendMessages)) {
    const notice = await message.channel
      .send({ content: `<@${message.author.id}> that was removed by AutoMod (${RULES[top.rule].label.toLowerCase()}).`, allowedMentions: { users: [message.author.id] } })
      .catch(() => null);
    if (notice) setTimeout(() => notice.delete().catch(() => {}), 6000).unref?.();
  }
  return { removed: deleted, action: applied, rule: top.rule };
}

module.exports = {
  RULES,
  ACTIONS,
  config,
  setEnabled,
  setRule,
  listEdit,
  detect,
  onMessage,
  incidents,
  incidentStats,
  recordIncident,
  matchWord,
  normaliseText,
  extractDomains,
  capsRatio,
  sweep,
  windows,
};

mod.on(require('discord.js').Events.MessageCreate, async (message) => {
  if (!message.guild || message.author?.bot) return undefined;
  const result = await onMessage(message);
  // A removed message earns no XP and triggers no automations.
  return result?.removed ? require('../core/events').STOP : undefined;
}, { priority: 100, label: 'automod:scan' });

module.exports.manifest = mod.manifest;
