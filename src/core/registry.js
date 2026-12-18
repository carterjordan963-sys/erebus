'use strict';

/**
 * Slash-command registry and verified synchronization.
 *
 * Every loaded command is published. (5.x loaded 30 commands but published
 * only the 24 on a hidden allowlist, so /config, /server, /voice, /starboard,
 * /custom and /automation never appeared in Discord.) Before publishing, the
 * whole payload is validated against Discord's rules and against the access
 * matrix; after publishing, the registered set is read back and compared with
 * the expected set. Every sync is recorded in command_sync_runs.
 */
const fs = require('fs');
const path = require('path');
const { Routes } = require('discord.js');
const config = require('../config');
const logger = require('./logger');
const locks = require('./locks');
const policies = require('../security/policies');

const commands = new Map();

const NAME = /^[-_\p{Ll}\p{Lo}\p{N}]{1,32}$/u;
const MAX_COMMANDS = 100;
const MAX_COMMAND_CHARS = 4000;

function register(command) {
  if (!command?.data?.name) throw new Error('Command is missing data.name');
  if (typeof command.execute !== 'function') throw new Error(`Command /${command.data.name} has no execute()`);
  if (commands.has(command.data.name)) throw new Error(`Duplicate command: ${command.data.name}`);
  commands.set(command.data.name, command);
}

function all() {
  return [...commands.values()];
}

function get(name) {
  return commands.get(name);
}

/** Everything loaded is published; kept as a function for existing callers. */
function published() {
  return all();
}

function collect(dir) {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      count += collect(full);
    } else if (entry.name.endsWith('.js') && entry.name !== 'shared.js') {
      const exported = require(full);
      for (const command of [exported].flat()) {
        if (command?.data?.name) {
          register(command);
          count += 1;
        }
      }
    }
  }
  return count;
}

function payload() {
  return all().map((command) => command.data.toJSON());
}

/* ------------------------------------------------------------ validation */

function optionChars(option) {
  let total = String(option.name || '').length + String(option.description || '').length;
  for (const choice of option.choices || []) total += String(choice.name || '').length + String(choice.value ?? '').length;
  for (const child of option.options || []) total += optionChars(child);
  return total;
}

function checkOptions(prefix, options, problems) {
  if ((options || []).length > 25) problems.push(`${prefix}: more than 25 options`);
  let optionalSeen = false;
  const names = new Set();
  for (const option of options || []) {
    const label = `${prefix} ${option.name}`;
    if (!NAME.test(String(option.name || ''))) problems.push(`${label}: invalid option name`);
    if (names.has(option.name)) problems.push(`${label}: duplicate option name`);
    names.add(option.name);
    const description = String(option.description || '');
    if (description.length < 1 || description.length > 100) problems.push(`${label}: description must be 1–100 characters`);
    if ((option.choices || []).length > 25) problems.push(`${label}: more than 25 choices`);
    if (option.type === 1 || option.type === 2) {
      checkOptions(label, option.options, problems);
      continue;
    }
    if (option.required && optionalSeen) problems.push(`${label}: required option after an optional one`);
    if (!option.required) optionalSeen = true;
  }
}

function subcommandPaths(json) {
  const paths = [];
  for (const option of json.options || []) {
    if (option.type === 1) paths.push(option.name);
    if (option.type === 2) for (const child of option.options || []) paths.push(`${option.name} ${child.name}`);
  }
  return paths;
}

/** Problems that would make Discord reject the payload or leave a command ungated. */
function validate(body = payload()) {
  const problems = [];
  if (body.length > MAX_COMMANDS) problems.push(`${body.length} commands (Discord allows ${MAX_COMMANDS})`);
  const names = new Set();
  for (const json of body) {
    const prefix = `/${json.name}`;
    if (!NAME.test(String(json.name || ''))) problems.push(`${prefix}: invalid command name`);
    if (names.has(json.name)) problems.push(`${prefix}: duplicate command`);
    names.add(json.name);
    const description = String(json.description || '');
    if (description.length < 1 || description.length > 100) problems.push(`${prefix}: description must be 1–100 characters`);
    checkOptions(prefix, json.options, problems);
    const chars = String(json.name).length + description.length + (json.options || []).reduce((sum, option) => sum + optionChars(option), 0);
    if (chars > MAX_COMMAND_CHARS) problems.push(`${prefix}: ${chars} characters (limit ${MAX_COMMAND_CHARS})`);
    const entry = policies.COMMANDS[json.name];
    if (!entry) {
      problems.push(`${prefix}: no access policy in security/policies.js`);
      continue;
    }
    const paths = subcommandPaths(json);
    for (const key of Object.keys(entry)) {
      if (key !== 'default' && !paths.includes(key) && !paths.some((p) => p.endsWith(` ${key}`))) {
        problems.push(`${prefix}: policy names unknown subcommand "${key}"`);
      }
    }
  }
  return problems;
}

/* ------------------------------------------------------------------ sync */

function db() {
  return require('../db/connection').db();
}

function recordRun({ scope, guildId, expected, registered, missing, unexpected, ok, error }) {
  try {
    db().prepare(`INSERT INTO command_sync_runs (scope, guild_id, expected, registered, missing, unexpected, ok, error, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(scope, guildId || null, expected, registered, JSON.stringify(missing || []), JSON.stringify(unexpected || []),
        ok ? 1 : 0, error ? String(error).slice(0, 500) : null, Date.now());
  } catch (recordError) {
    logger.warn('Could not record the command sync result', recordError);
  }
}

function compare(expectedNames, registeredNames) {
  const expected = new Set(expectedNames);
  const registered = new Set(registeredNames);
  return {
    missing: [...expected].filter((name) => !registered.has(name)).sort(),
    unexpected: [...registered].filter((name) => !expected.has(name)).sort(),
  };
}

async function syncTarget(rest, route, scope, guildId, body) {
  const expectedNames = body.map((command) => command.name);
  try {
    await rest.put(route, { body });
    const registered = await rest.get(route);
    const registeredNames = (Array.isArray(registered) ? registered : []).filter((c) => (c.type ?? 1) === 1).map((c) => c.name);
    const { missing, unexpected } = compare(expectedNames, registeredNames);
    const ok = !missing.length && !unexpected.length;
    const result = { scope, guildId, expected: expectedNames.length, registered: registeredNames.length, missing, unexpected, ok, error: null };
    recordRun(result);
    return result;
  } catch (error) {
    const result = { scope, guildId, expected: expectedNames.length, registered: 0, missing: expectedNames, unexpected: [], ok: false, error: error?.message || String(error) };
    recordRun(result);
    return result;
  }
}

/**
 * Publish the command set and verify it. Scope 'guild' (default) publishes
 * to each server the bot is in (instant updates); 'global' publishes once
 * and clears this application's per-server copies to avoid duplicates.
 */
async function sync(client, { scope = config.commandScope, guildIds } = {}) {
  const body = payload();
  const problems = validate(body);
  if (problems.length) {
    const error = `Command payload failed validation: ${problems.join('; ')}`;
    logger.error(error);
    recordRun({ scope, guildId: null, expected: body.length, registered: 0, missing: [], unexpected: [], ok: false, error });
    return [{ scope, guildId: null, ok: false, error, expected: body.length, registered: 0, missing: [], unexpected: [] }];
  }
  return locks.withLock('command-sync', async () => {
    const rest = client.rest;
    const appId = client.application?.id || client.user.id;
    const results = [];
    const targets = guildIds?.length ? guildIds : config.guildId ? [config.guildId] : [...client.guilds.cache.keys()];
    if (scope === 'global') {
      results.push(await syncTarget(rest, Routes.applicationCommands(appId), 'global', null, body));
      for (const guildId of targets) {
        await rest.put(Routes.applicationGuildCommands(appId, guildId), { body: [] })
          .catch((error) => logger.warn(`Could not clear per-server commands in ${guildId}`, error));
      }
    } else {
      for (const guildId of targets) {
        results.push(await syncTarget(rest, Routes.applicationGuildCommands(appId, guildId), 'guild', guildId, body));
      }
    }
    for (const result of results) {
      const where = result.guildId ? `server ${result.guildId}` : 'global scope';
      if (result.ok) logger.info(`Commands verified in ${where}: ${result.registered}/${result.expected}`);
      else logger.warn(`Command sync in ${where} is incomplete: ${result.error || `missing ${result.missing.join(', ') || 'none'}; unexpected ${result.unexpected.join(', ') || 'none'}`}`);
    }
    return results;
  }, { ttlMs: 5 * 60_000, busyMessage: 'A command sync is already running.' });
}

function lastSync(guildId = null) {
  try {
    const row = guildId
      ? db().prepare('SELECT * FROM command_sync_runs WHERE guild_id = ? OR guild_id IS NULL ORDER BY id DESC LIMIT 1').get(String(guildId))
      : db().prepare('SELECT * FROM command_sync_runs ORDER BY id DESC LIMIT 1').get();
    if (!row) return null;
    return { ...row, missing: JSON.parse(row.missing || '[]'), unexpected: JSON.parse(row.unexpected || '[]'), ok: Boolean(row.ok) };
  } catch {
    return null;
  }
}

/** Idempotency claims (kept here for existing callers; see core/locks.js). */
const claim = (key, ttlMs) => locks.claim(key, ttlMs);
const release = (key) => locks.release(key);

module.exports = {
  register,
  all,
  get,
  published,
  collect,
  loadDirectory: collect,
  payload,
  validate,
  subcommandPaths,
  sync,
  lastSync,
  compare,
  claim,
  release,
};
