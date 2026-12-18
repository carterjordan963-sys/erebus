'use strict';

/**
 * npm run deploy — publish the slash commands without starting the bot, then
 * read them back from Discord and compare.
 *
 * The bot already does this on every start; this script is for checking a
 * deployment or forcing a refresh. It uses the same code path as startup
 * (core/registry.sync): validate the payload, publish, read back, and record
 * the result in command_sync_runs, which /diagnostics commands shows.
 *
 *   EREBUS_COMMAND_SCOPE=guild (default)  publish to each server the bot is in
 *   EREBUS_COMMAND_SCOPE=global           publish once, clear per-server copies
 *   DISCORD_GUILD_ID                      limit to one server
 *
 * `npm run deploy -- --check` validates the payload and prints it, offline.
 */
const path = require('node:path');
const { REST, Routes } = require('discord.js');
const config = require('../src/config');
const logger = require('../src/core/logger');
const connection = require('../src/db/connection');
const registry = require('../src/core/registry');

async function main() {
  const offline = process.argv.includes('--check');
  connection.connect(offline ? ':memory:' : config.dbPath);
  connection.migrate({ backup: !offline });
  const count = registry.collect(path.join(__dirname, '..', 'src', 'commands'));
  const body = registry.payload();
  const problems = registry.validate(body);
  if (problems.length) throw new Error(`Command definitions have problems:\n- ${problems.join('\n- ')}`);
  logger.info(`${body.length} commands from ${count} files passed validation`);
  if (offline) {
    for (const command of body) logger.info(`/${command.name} · ${registry.subcommandPaths(command).length || 0} subcommands`);
    return;
  }

  if (!config.token) throw new Error('DISCORD_BOT_TOKEN is not set.');
  const rest = new REST({ version: '10' }).setToken(config.token);
  const application = await rest.get(Routes.currentApplication());
  const guildIds = config.guildId
    ? [config.guildId]
    : (await rest.get(Routes.userGuilds())).map((guild) => guild.id);
  // registry.sync needs only these client fields.
  const client = { rest, application: { id: application.id }, user: { id: application.id }, guilds: { cache: new Map(guildIds.map((id) => [id, null])) } };
  const results = await registry.sync(client, { scope: config.commandScope, guildIds });
  const failed = results.filter((result) => !result.ok);
  logger.info(`Command sync: ${results.length - failed.length}/${results.length} target(s) verified (${config.commandScope} scope)`);
  if (failed.length) {
    process.exitCode = 1;
    for (const result of failed) logger.warn(`Not verified: ${result.error || `missing ${result.missing.join(', ') || 'none'}; unexpected ${result.unexpected.join(', ') || 'none'}`}`);
  }
}

main()
  .catch((error) => {
    logger.error('Command registration failed', error);
    process.exitCode = 1;
  })
  .finally(() => {
    try { connection.close(); } catch { /* not open */ }
  });
