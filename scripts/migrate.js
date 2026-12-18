'use strict';

/**
 * npm run migrate — apply pending database migrations without starting the bot.
 *
 * Existing databases are backed up and the backup verified before the first
 * pending migration runs (see src/db/connection.js). Row counts of every
 * existing table are compared before and after; the run fails loudly if any
 * table lost rows. `npm run migrate -- --status` only reports.
 */
const path = require('node:path');
const config = require('../src/config');
const connection = require('../src/db/connection');
const logger = require('../src/core/logger');

const statusOnly = process.argv.includes('--status');

function where(file) {
  if (!file) return 'none';
  const relative = path.relative(config.root, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : path.basename(file);
}

try {
  connection.connect();
  const before = connection.migrationState();
  logger.info(`Migrations: ${before.applied.length} applied, ${before.pending.length} pending${before.unknown.length ? `, ${before.unknown.length} from a newer release` : ''}`);
  if (statusOnly) {
    if (before.pending.length) logger.info(`Pending: ${before.pending.join(', ')}`);
  } else if (!before.pending.length) {
    logger.info('Database is already up to date. Nothing was changed.');
  } else {
    const ran = connection.migrate();
    logger.info(`Applied ${ran.length} migration(s): ${ran.join(', ')}`);
    logger.info(`Pre-migration backup: ${where(ran.backup?.path)}${ran.backup ? ` (${ran.backup.tables} tables, ${ran.backup.rows} rows, verified)` : ''}`);
    logger.info(`Row counts verified for ${ran.verifiedTables} existing table(s): none decreased.`);
  }
  const check = connection.quickCheck();
  if (!check.ok) throw new Error(`Integrity check reported: ${check.result}`);
  logger.info(`Integrity check: ok · ${connection.userTables().length} tables`);
  connection.close();
} catch (error) {
  logger.error('Migration failed', error);
  try { connection.close(); } catch { /* already closed */ }
  process.exitCode = 1;
}
