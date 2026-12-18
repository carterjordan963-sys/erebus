'use strict';

/**
 * Application kernel: bootstrap, wiring and lifecycle.
 *
 * Start-up (each step logs its outcome; secrets are never printed):
 *   1. configuration check — a token must be present
 *   2. database — connect, verified pre-migration backup, migrations,
 *      row-count verification
 *   3. modules — collect manifests, mount routes, jobs and event
 *      subscriptions; load and validate every slash command
 *   4. gateway login
 *   5. ready — bot owners, one-time role conversion, verified command sync,
 *      scheduler, module ready hooks (recovery, panel reconciliation)
 *
 * Shutdown stops the scheduler, then the gateway, then the database.
 */
const path = require('path');
const { Client, Events, GatewayIntentBits, Options, Partials, ActivityType } = require('discord.js');
const config = require('../config');
const logger = require('../core/logger');
const context = require('../core/context');
const connection = require('../db/connection');
const registry = require('../core/registry');
const interactions = require('../core/interactions');
const jobs = require('../core/jobs');
const sessions = require('../core/sessions');
const locks = require('../core/locks');
const { hub } = require('../core/events');
const authz = require('../security/authz');
const audit = require('../services/audit');
const modules = require('./modules');

const state = {
  startedAt: Date.now(),
  readyAt: null,
  manifests: [],
  commandCount: 0,
  migrations: [],
  migrationBackup: null,
  integrity: null,
  client: null,
  shuttingDown: false,
};

/**
 * Cache bounds for a small host (the target has about 256 MB of memory): at
 * most 100 messages per channel (discord.js keeps 200), and cached messages
 * older than six hours are swept every hour, so quiet channels do not hold
 * their history for the life of the process. Message logs therefore show the
 * text of recent messages only. Other caches keep discord.js defaults.
 */
const CACHE_LIMITS = Object.freeze({ messagesPerChannel: 100, messageLifetimeSeconds: 6 * 3600, sweepIntervalSeconds: 3600 });

function createClient() {
  return new Client({
    allowedMentions: { parse: [], repliedUser: false },
    makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: CACHE_LIMITS.messagesPerChannel }),
    sweepers: {
      ...Options.DefaultSweeperSettings,
      messages: { interval: CACHE_LIMITS.sweepIntervalSeconds, lifetime: CACHE_LIMITS.messageLifetimeSeconds },
    },
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel, Partials.GuildMember, Partials.Message, Partials.Reaction, Partials.User],
  });
}

/** Mount every module manifest. Returns the manifests. */
function mountModules() {
  const manifests = modules.load();
  for (const manifest of manifests) {
    interactions.mount(manifest);
    for (const job of manifest.jobs) jobs.register(job.kind, job.handler, { module: manifest.name });
    for (const event of manifest.events) hub.subscribe(event);
  }
  jobs.register('core.housekeeping', housekeeping, { module: 'kernel' });
  state.manifests = manifests;
  return manifests;
}

function loadCommands() {
  state.commandCount = registry.collect(path.join(__dirname, '..', 'commands'));
  const problems = registry.validate();
  if (problems.length) logger.error(`Command definitions have problems; command sync will be skipped until fixed: ${problems.join('; ')}`);
  return state.commandCount;
}

async function housekeeping() {
  try {
    const purgedSessions = sessions.purge();
    const purgedLocks = locks.purge();
    if (purgedSessions || purgedLocks) logger.debug(`Housekeeping: ${purgedSessions} sessions, ${purgedLocks} locks removed`);
  } finally {
    jobs.ensure('core.housekeeping', Date.now() + 60 * 60_000);
  }
}

/** Bot owners: DISCORD_OWNER_IDS, else the application owner or team. */
async function resolveOwners(client) {
  if (config.ownerIds.length) {
    logger.info(`Bot owners: ${config.ownerIds.length} configured in DISCORD_OWNER_IDS`);
    return;
  }
  try {
    const application = await client.application.fetch();
    const owner = application.owner;
    const ids = owner?.members ? [...owner.members.keys()] : owner?.id ? [owner.id] : [];
    for (const id of ids.map(String)) {
      if (/^\d{15,25}$/.test(id) && !config.ownerSet.has(id)) {
        config.ownerSet.add(id);
        config.ownerIds.push(id);
      }
    }
    logger.info(`Bot owners: ${config.ownerIds.length} from the application ${owner?.members ? 'team' : 'owner'}`);
  } catch (error) {
    logger.warn('Could not read the application owner. Server owners and owner roles still have owner access in their own server.', error);
  }
}

function convertLegacyRoles(guild) {
  const summary = authz.migrateLegacyRoles(guild, {
    record: (detail) => audit.record({ guildId: guild.id, kind: 'authz.legacy-roles-converted', detail }),
  });
  if (!summary) return;
  const added = Object.entries(summary.added).filter(([, ids]) => ids.length).map(([tier, ids]) => `${tier}: ${ids.length}`);
  logger.info(`Access roles for server ${guild.id} converted to explicit IDs${added.length ? ` (${added.join(', ')})` : ' (none found)'}`);
}

async function runReadyHooks(client) {
  const hooks = state.manifests.flatMap((manifest) => manifest.ready).sort((a, b) => a.order - b.order);
  for (const hook of hooks) {
    const started = Date.now();
    try {
      await hook.run(client);
      logger.debug(`${hook.label} finished in ${Date.now() - started}ms`);
    } catch (error) {
      logger.error(`${hook.label} failed`, error);
    }
  }
}

async function onReady(client) {
  await context.run({ source: 'ready', correlationId: context.newId('ready') }, async () => {
    logger.info(`Connected to Discord in ${client.guilds.cache.size} server(s)`);
    await resolveOwners(client);
    if (!config.clientId) config.clientId = client.user.id;
    for (const guild of client.guilds.cache.values()) {
      try { convertLegacyRoles(guild); } catch (error) { logger.error(`Access role conversion failed for server ${guild.id}`, error); }
    }
    try {
      await registry.sync(client);
    } catch (error) {
      logger.error('Command sync failed', error);
    }
    jobs.recover({ all: true }); // before start(): no job of this process is running yet
    jobs.start(client);
    jobs.ensure('core.housekeeping', Date.now() + 10 * 60_000);
    await runReadyHooks(client);
    client.user.setPresence({ activities: [{ name: 'over the server', type: ActivityType.Watching }], status: 'online' });
    state.readyAt = Date.now();
    logger.info(`Ready in ${Math.round((state.readyAt - state.startedAt) / 100) / 10}s`);
  });
}

function installShutdown(client) {
  let pending = null;
  const shutdown = (reason, exitCode = 0) => {
    if (pending) return pending;
    state.shuttingDown = true;
    pending = (async () => {
      logger.warn(`${reason}: shutting down`);
      let code = exitCode;
      try { await jobs.stop(); } catch (error) { logger.error('Scheduler did not stop cleanly', error); code = 1; }
      try { await client.destroy(); } catch (error) { logger.warn('Gateway shutdown reported an error', error); code = 1; }
      try { connection.close(); } catch (error) { logger.error('Database close failed', error); code = 1; }
      process.exitCode = code;
    })();
    return pending;
  };
  process.once('SIGTERM', () => shutdown('SIGTERM').catch((error) => logger.error('Shutdown failed', error)));
  process.once('SIGINT', () => shutdown('SIGINT').catch((error) => logger.error('Shutdown failed', error)));
  process.once('unhandledRejection', (reason) => {
    logger.error('Unhandled rejection; stopping to avoid running in an unknown state', reason);
    shutdown('Unhandled rejection', 1).catch(() => {});
  });
  process.once('uncaughtException', (error) => {
    logger.error('Uncaught exception; stopping to avoid running in an unknown state', error);
    shutdown('Uncaught exception', 1).catch(() => {});
  });
  return shutdown;
}

function prepareDatabase() {
  connection.connect(config.dbPath);
  const ran = connection.migrate({ backupDir: config.backupDir });
  state.migrations = [...ran];
  state.migrationBackup = ran.backup?.path || null;
  const check = connection.quickCheck();
  state.integrity = { ok: check.ok, result: check.result, at: Date.now() };
  if (check.ok) logger.info('Database integrity check passed');
  else logger.error(`Database integrity check reported problems: ${check.result}`);
  return ran;
}

async function start() {
  if (!config.token) {
    logger.error('Missing required environment variable: DISCORD_BOT_TOKEN');
    logger.info('Set DISCORD_BOT_TOKEN in the host environment or the project .env file. Never share the token in chat or commit it.');
    process.exitCode = 1;
    return null;
  }
  for (const warning of config.warnings) logger.warn(warning);
  logger.info(`EREBUS ${config.version} starting (node ${process.version}, database driver preference: ${config.sqliteDriver || 'auto'})`);

  prepareDatabase();
  const manifests = mountModules();
  loadCommands();
  logger.info(`Modules: ${manifests.length} · routes: ${interactions.routes.size} · jobs: ${jobs.handlers.size} · events: ${hub.events().length} · commands: ${state.commandCount}`);

  const client = createClient();
  state.client = client;
  client.once(Events.ClientReady, () => onReady(client).catch((error) => logger.error('Ready sequence failed', error)));
  client.on(Events.InteractionCreate, (interaction) => {
    interactions.handle(interaction).catch((error) => logger.error('Interaction handling crashed', error));
  });
  hub.subscribe({
    event: Events.GuildCreate,
    module: 'kernel',
    label: 'kernel:guild-join',
    handler: async (guild) => {
      logger.info(`Joined server ${guild.id}`);
      convertLegacyRoles(guild);
      await registry.sync(client, { guildIds: [guild.id] });
    },
  });
  hub.attach(client);
  client.on(Events.Error, (error) => logger.error('Gateway client error', error));
  client.on(Events.Warn, (message) => logger.warn(`Gateway warning: ${message}`));
  installShutdown(client);
  await client.login(config.token);
  return client;
}

function status() {
  return {
    version: config.version,
    startedAt: state.startedAt,
    readyAt: state.readyAt,
    uptimeMs: Date.now() - state.startedAt,
    modules: state.manifests.length,
    commands: state.commandCount,
    routes: interactions.routes.size,
    events: hub.events().length,
    jobs: jobs.handlers.size,
    migrations: state.migrations,
    migrationBackup: state.migrationBackup,
    integrity: state.integrity,
    shuttingDown: state.shuttingDown,
  };
}

module.exports = { start, status, mountModules, loadCommands, prepareDatabase, resolveOwners, createClient, CACHE_LIMITS, state };
