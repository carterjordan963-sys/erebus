'use strict';

/**
 * npm run backup — write a verified copy of the database.
 *
 * VACUUM INTO makes a consistent copy even while the bot is running (a plain
 * file copy of a WAL database is not safe). The copy is then opened, checked
 * with PRAGMA quick_check and compared table by table with the live row
 * counts; the script fails if any of that does not match.
 *
 * The copy goes to EREBUS_BACKUP_DIR (default: data/backups next to the
 * database). Optional label: npm run backup -- before-upgrade
 */
const path = require('node:path');
const config = require('../src/config');
const connection = require('../src/db/connection');
const logger = require('../src/core/logger');

function where(file) {
  const relative = path.relative(config.root, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative : path.basename(file);
}

function main() {
  if (config.dbPath === ':memory:') throw new Error('Refusing to back up an in-memory database.');
  const label = String(process.argv[2] || 'manual').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40) || 'manual';
  connection.connect();
  try {
    const target = path.join(config.backupDir, connection.backupName(label));
    const result = connection.backupTo(target);
    logger.info(`Backup written and verified: ${where(result.path)} (${result.tables} tables, ${result.rows} rows, ${(result.bytes / 1024).toFixed(0)} KB)`);
  } finally {
    connection.close();
  }
}

try {
  main();
} catch (error) {
  logger.error('Backup failed', error);
  process.exitCode = 1;
}
