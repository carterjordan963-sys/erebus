'use strict';

/**
 * Configuration loading and validation.
 *
 * Precedence (highest first):
 *   1. Host environment variables (panel / container settings).
 *   2. The project-root `.env` file (only fills keys the host did not set).
 *   3. Built-in defaults, which are only used for keys that are missing.
 *
 * Guild-specific settings live in the database (`guild_settings`) and are
 * never overwritten from here. Every variable name used by 5.x is still read
 * with the same meaning; new variables are optional.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const VERSION = require('../package.json').version;

function loadEnvFile(file, env = process.env) {
  if (!fs.existsSync(file)) return 0;
  let loaded = 0;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in env)) {
      env[key] = value;
      loaded += 1;
    }
  }
  return loaded;
}

loadEnvFile(path.join(ROOT, '.env'));

/**
 * A Discord bot token is three dot-separated segments. Only dedicated
 * bot-token variables are accepted; unrelated Git, update or package-manager
 * variables may hold other credentials and are never treated as token storage.
 */
const TOKEN_SHAPE = /^[\w-]{18,}={0,2}\.[\w-]{5,}\.[\w-]{18,}$/;
const TOKEN_SOURCES = ['DISCORD_BOT_TOKEN', 'DISCORD_TOKEN', 'BOT_TOKEN'];
const SNOWFLAKE = /^\d{15,25}$/;

function resolveToken(env = process.env) {
  for (const name of TOKEN_SOURCES) {
    const value = String(env[name] || '').trim().replace(/^Bot\s+/i, '');
    if (TOKEN_SHAPE.test(value)) return { token: value, source: name };
  }
  return { token: '', source: null };
}

/** Bot tokens carry the application's user id (base64) in their first segment. */
function clientIdFromToken(value) {
  const head = String(value || '').split('.')[0];
  if (!head) return '';
  const decoded = Buffer.from(head, 'base64').toString('utf8').replace(/\D/g, '');
  return SNOWFLAKE.test(decoded) ? decoded : '';
}

/**
 * Database location, unchanged from 5.x so an upgrade keeps using the same
 * file: DATABASE_PATH wins; Pterodactyl-style hosts keep it inside the project
 * volume; otherwise a writable /data mount is preferred; else ./data.
 */
function defaultDbPath({ cwd = process.cwd(), exists = fs.existsSync, stat = fs.statSync, access = fs.accessSync } = {}) {
  if (String(cwd).startsWith('/home/container')) return path.join(ROOT, 'data', 'erebus.db');
  try {
    if (exists('/data') && stat('/data').isDirectory()) {
      access('/data', fs.constants.W_OK);
      return path.join('/data', 'erebus.db');
    }
  } catch {
    /* fall through to the project folder */
  }
  return path.join(ROOT, 'data', 'erebus.db');
}

function parseIdList(value) {
  return [...new Set(String(value || '').split(/[,\s]+/).map((id) => id.trim()).filter((id) => SNOWFLAKE.test(id)))];
}

function parseInteger(value, fallback, { min = -Infinity, max = Infinity } = {}) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(number)));
}

function httpsOrEmpty(value) {
  const text = String(value || '').trim();
  return /^https:\/\/\S+$/i.test(text) && text.length <= 512 ? text : '';
}

function build(env = process.env) {
  const resolved = resolveToken(env);
  const ownerIds = parseIdList(env.DISCORD_OWNER_IDS);
  const dbPath = String(env.DATABASE_PATH || '').trim() || defaultDbPath();
  const dataDir = dbPath === ':memory:' ? path.join(ROOT, 'data') : path.dirname(dbPath);
  const warnings = [];
  if (env.DISCORD_OWNER_IDS && !ownerIds.length) warnings.push('DISCORD_OWNER_IDS is set but contains no valid Discord user IDs; it was ignored.');
  const logLevel = ['debug', 'info', 'warn', 'error'].includes(String(env.LOG_LEVEL || '').toLowerCase())
    ? String(env.LOG_LEVEL).toLowerCase() : 'info';
  const logFormat = String(env.LOG_FORMAT || '').toLowerCase() === 'json' ? 'json' : 'text';
  const commandScope = String(env.EREBUS_COMMAND_SCOPE || 'guild').toLowerCase() === 'global' ? 'global' : 'guild';
  return {
    version: VERSION,
    root: ROOT,
    token: resolved.token,
    tokenSource: resolved.source,
    resolveToken,
    clientId: SNOWFLAKE.test(String(env.DISCORD_CLIENT_ID || '')) ? String(env.DISCORD_CLIENT_ID) : clientIdFromToken(resolved.token),
    // Configured EREBUS owners. When empty, the Discord application owner (or
    // team members) is resolved after login. Guild owners are never promoted
    // to EREBUS owner; they have their own, separate access tier.
    ownerIds,
    ownerSet: new Set(ownerIds),
    ownerSource: ownerIds.length ? 'DISCORD_OWNER_IDS' : 'application',
    guildId: SNOWFLAKE.test(String(env.DISCORD_GUILD_ID || '')) ? String(env.DISCORD_GUILD_ID) : '',
    dbPath,
    dataDir,
    backupDir: String(env.EREBUS_BACKUP_DIR || '').trim() || path.join(dataDir, 'backups'),
    logLevel,
    logFormat,
    commandScope,
    reconcileIntervalMinutes: parseInteger(env.EREBUS_RECONCILE_INTERVAL_MINUTES, 30, { min: 5, max: 1440 }),
    sqliteDriver: String(env.EREBUS_SQLITE_DRIVER || '').trim() || null,
    brand: 'EREBUS',
    iconUrl: httpsOrEmpty(env.EREBUS_ICON_URL),
    platformApiUrl: httpsOrEmpty(env.EREBUS_PLATFORM_API_URL),
    platformSyncSecretPresent: Boolean(String(env.EREBUS_PLATFORM_SYNC_SECRET || '').trim()),
    commerceAlertChannelId: SNOWFLAKE.test(String(env.EREBUS_COMMERCE_ALERT_CHANNEL_ID || '')) ? String(env.EREBUS_COMMERCE_ALERT_CHANNEL_ID) : '',
    bannerUrl: httpsOrEmpty(env.EREBUS_BANNER_URL),
    warnings,
  };
}

/** A safe description of the configuration for logs and diagnostics. */
function describe(config) {
  return {
    version: config.version,
    tokenPresent: Boolean(config.token),
    tokenSource: config.tokenSource,
    clientIdKnown: Boolean(config.clientId),
    ownerSource: config.ownerSource,
    configuredOwnerCount: config.ownerIds.length,
    guildScoped: Boolean(config.guildId),
    commandScope: config.commandScope,
    dbPath: config.dbPath,
    backupDir: config.backupDir,
    logLevel: config.logLevel,
    logFormat: config.logFormat,
  };
}

const config = build();

module.exports = config;
Object.defineProperties(module.exports, {
  build: { value: build },
  describe: { value: () => describe(config) },
  describeConfig: { value: describe },
  loadEnvFile: { value: loadEnvFile },
  clientIdFromToken: { value: clientIdFromToken },
  defaultDbPath: { value: defaultDbPath },
  parseIdList: { value: parseIdList },
  TOKEN_SOURCES: { value: TOKEN_SOURCES },
});
