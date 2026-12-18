'use strict';

/**
 * npm run health — offline readiness check for a host, without connecting to
 * Discord. It opens the real database, applies pending migrations (with the
 * verified pre-migration backup), runs an integrity check, loads every module
 * and command, and validates the command payload and the access policy for
 * every command.
 *
 * Nothing secret is printed: the token is reported only as present/missing.
 */
const path = require('node:path');
const config = require('../src/config');
const logger = require('../src/core/logger');
const connection = require('../src/db/connection');

function where(file) {
  const relative = path.relative(config.root, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : `${path.basename(file)} (outside the project folder)`;
}

function main() {
  const report = [];
  const problems = [];
  let connected = false;
  try {
    if (!config.token) problems.push('DISCORD_BOT_TOKEN is not set.');
    report.push(`token: ${config.token ? 'present' : 'missing'}`);
    for (const warning of config.warnings) report.push(`config warning: ${warning}`);

    connection.connect(config.dbPath);
    connected = true;
    const ran = connection.migrate();
    report.push(`database: ${where(config.dbPath)} · ${connection.userTables().length} tables`);
    report.push(`migrations applied this run: ${ran.length ? ran.join(', ') : 'none (up to date)'}`);
    const check = connection.quickCheck();
    report.push(`integrity: ${check.result}`);
    if (!check.ok) problems.push(`SQLite quick_check: ${check.result}`);

    const kernel = require('../src/app/kernel');
    const manifests = kernel.mountModules();
    const commands = kernel.loadCommands();
    const registry = require('../src/core/registry');
    const interactions = require('../src/core/interactions');
    const jobs = require('../src/core/jobs');
    const { hub } = require('../src/core/events');
    const policies = require('../src/security/policies');
    report.push(`modules: ${manifests.length} · commands: ${commands} · routes: ${interactions.routes.size} · jobs: ${jobs.handlers.size} · events: ${hub.events().length}`);
    for (const problem of registry.validate()) problems.push(`command payload: ${problem}`);
    for (const json of registry.payload()) {
      if (!policies.COMMANDS[json.name]) problems.push(`/${json.name} has no access policy`);
    }

    const stats = jobs.stats();
    report.push(`jobs: ${Object.entries(stats.counts || {}).map(([status, n]) => `${status} ${n}`).join(', ') || 'none'}${stats.unhandled?.length ? ` · no handler: ${stats.unhandled.join(', ')}` : ''}`);
    if (stats.unhandled?.length) problems.push(`jobs without a handler: ${stats.unhandled.join(', ')}`);
    report.push(`command scope: ${config.commandScope}${config.guildId ? ' (one server)' : ''}`);
    report.push(`backups: ${where(config.backupDir)}`);
  } catch (error) {
    problems.push(error.message);
  } finally {
    if (connected) connection.close();
  }
  const body = report.map((line) => `  ${line}`).join('\n');
  if (problems.length) {
    logger.error(`Health check failed (${problems.length})\n${body}\n${problems.map((line) => `  ✗ ${line}`).join('\n')}`);
    process.exitCode = 1;
  } else {
    logger.info(`Health check passed\n${body}`);
  }
}

main();
