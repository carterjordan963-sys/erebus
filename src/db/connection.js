'use strict';

/**
 * The one database connection.
 *
 * - Drivers: Node's built-in `node:sqlite` (preferred), `better-sqlite3` when
 *   installed, or `node-sqlite3-wasm` (no compiler needed). The driver is
 *   chosen once per process; EREBUS_SQLITE_DRIVER can pin it.
 * - Parameters are normalised for every driver (undefined -> NULL,
 *   booleans -> 0/1) so a stray boolean cannot crash a write.
 * - Migrations are ordered, recorded in `migrations`, each one runs inside a
 *   transaction, and a verified backup is taken before the first pending
 *   migration touches an existing database.
 */

const fs = require('fs');
const path = require('path');
const config = require('../config');
const logger = require('../core/logger');

let handle = null;
let openedPath = null;

function attempt(name) {
  try {
    return require(name);
  } catch {
    return null;
  }
}

/** SQLite rejects undefined and booleans; normalise once for every driver. */
function clean(args) {
  return args.map((value) => {
    if (value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    return value;
  });
}

function transactions(raw) {
  let depth = 0;
  return (fn) => (...args) => {
    const outer = depth === 0;
    const savepoint = `erebus_sp_${depth}`;
    raw.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`);
    depth += 1;
    try {
      const result = fn(...args);
      if (result && typeof result.then === 'function') {
        throw new TypeError('Database transactions must be synchronous; await outside the transaction.');
      }
      raw.exec(outer ? 'COMMIT' : `RELEASE ${savepoint}`);
      return result;
    } catch (error) {
      try {
        raw.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
      } catch (rollbackError) {
        logger.error('SQLite rollback could not complete', rollbackError);
      }
      throw error;
    } finally {
      depth -= 1;
    }
  };
}

function wrapNodeSqlite(raw) {
  const statement = (sql) => {
    const prepared = raw.prepare(sql);
    return {
      run: (...values) => prepared.run(...clean(values)),
      get: (...values) => prepared.get(...clean(values)),
      all: (...values) => prepared.all(...clean(values)),
    };
  };
  return {
    driver: 'node:sqlite',
    raw,
    prepare: statement,
    exec: (sql) => raw.exec(sql),
    pragma: (text) => raw.prepare(`PRAGMA ${text}`).all(),
    transaction: transactions(raw),
    close: () => raw.close(),
  };
}

function wrapBetter(raw) {
  const statement = (sql) => {
    const prepared = raw.prepare(sql);
    return {
      run: (...values) => prepared.run(...clean(values)),
      get: (...values) => prepared.get(...clean(values)),
      all: (...values) => prepared.all(...clean(values)),
    };
  };
  return {
    driver: 'better-sqlite3',
    raw,
    prepare: statement,
    exec: (sql) => raw.exec(sql),
    pragma: (text) => raw.pragma(text),
    transaction: transactions(raw),
    close: () => raw.close(),
  };
}

/**
 * node-sqlite3-wasm statements are not garbage collected, so each prepared
 * statement is finalised immediately after its single use.
 */
function wrapWasm(raw) {
  function statement(sql) {
    const prepared = raw.prepare(sql);
    let finalized = false;
    const finish = () => {
      if (finalized) return;
      finalized = true;
      try { prepared.finalize(); } catch { /* nothing left to free */ }
    };
    const args = (values) => {
      const list = clean(values);
      return list.length ? [list.length === 1 ? list[0] : list] : [];
    };
    return {
      run: (...values) => { try { return prepared.run(...args(values)); } finally { finish(); } },
      get: (...values) => { try { return prepared.get(...args(values)); } finally { finish(); } },
      all: (...values) => { try { return prepared.all(...args(values)); } finally { finish(); } },
    };
  }
  return {
    driver: 'node-sqlite3-wasm',
    raw,
    prepare: statement,
    exec: (sql) => raw.exec(sql),
    pragma(text) {
      try {
        return raw.all(`PRAGMA ${text}`);
      } catch {
        try { raw.exec(`PRAGMA ${text}`); } catch { /* advisory on this host */ }
        return [];
      }
    },
    transaction: transactions(raw),
    close: () => raw.close(),
  };
}

function openDriver(file, preference) {
  const order = preference ? [preference] : ['node', 'better', 'wasm'];
  for (const kind of order) {
    if (kind === 'node') {
      const builtin = attempt('node:sqlite');
      if (builtin) return wrapNodeSqlite(new builtin.DatabaseSync(file));
    }
    if (kind === 'better') {
      const Better = attempt('better-sqlite3');
      if (Better) return wrapBetter(new Better(file));
    }
    if (kind === 'wasm') {
      const wasm = attempt('node-sqlite3-wasm');
      if (wasm) return wrapWasm(new wasm.Database(file));
    }
  }
  throw new Error('No SQLite driver available. Run `npm ci` (node-sqlite3-wasm needs no compiler) or use Node 22.5 or newer.');
}

function connect(file = config.dbPath) {
  if (handle) return handle;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  handle = openDriver(file, config.sqliteDriver || process.env.EREBUS_SQLITE_DRIVER);
  openedPath = file;
  handle.pragma('journal_mode = WAL');
  handle.pragma('foreign_keys = ON');
  handle.pragma('busy_timeout = 5000');
  const mode = handle.pragma('journal_mode')[0];
  logger.info(`Database: ${handle.driver} at ${file}${mode ? ` (journal ${Object.values(mode)[0]})` : ''}`);
  return handle;
}

function db() {
  if (!handle) throw new Error('Database is not connected');
  return handle;
}

function isConnected() {
  return Boolean(handle);
}

function transaction(fn) {
  return db().transaction(fn)();
}

function close() {
  if (!handle) return;
  try { handle.close(); } finally {
    handle = null;
    openedPath = null;
  }
}

function migrationFiles(dir = path.join(__dirname, 'migrations')) {
  return fs.readdirSync(dir).filter((name) => /^\d{3}_.+\.js$/.test(name)).sort().map((file) => {
    const migration = require(path.join(dir, file));
    if (!migration || !migration.id || typeof migration.up !== 'function') throw new Error(`Invalid migration: ${file}`);
    if (!file.startsWith(migration.id)) throw new Error(`Migration ${file} declares a mismatched id ${migration.id}`);
    return { file, ...migration };
  });
}

function ensureMigrationTable(conn) {
  conn.exec('CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
}

function migrationState(conn = db()) {
  ensureMigrationTable(conn);
  const applied = new Set(conn.prepare('SELECT id FROM migrations').all().map((row) => row.id));
  const files = migrationFiles();
  return {
    applied: files.filter((m) => applied.has(m.id)).map((m) => m.id),
    pending: files.filter((m) => !applied.has(m.id)).map((m) => m.id),
    unknown: [...applied].filter((id) => !files.some((m) => m.id === id)),
    latest: files.length ? files[files.length - 1].id : null,
  };
}

function userTables(conn = db()) {
  return conn.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map((row) => row.name);
}

function rowCounts(conn = db(), tables = userTables(conn)) {
  const counts = {};
  for (const name of tables) {
    if (!/^[a-z_][a-z0-9_]*$/i.test(name)) continue;
    counts[name] = Number(conn.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n || 0);
  }
  return counts;
}

function quickCheck(conn = db()) {
  try {
    const rows = conn.prepare('PRAGMA quick_check').all();
    const value = rows[0] ? String(Object.values(rows[0])[0]) : 'unavailable';
    return { ok: value === 'ok', result: value };
  } catch (error) {
    return { ok: false, result: `quick_check failed: ${error.message}` };
  }
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Consistent online backup using VACUUM INTO, then verification that the copy
 * opens, passes quick_check and holds the same row counts.
 */
function backupTo(target, { conn = db(), verify = true } = {}) {
  if (openedPath === ':memory:' && conn === handle) throw new Error('Refusing to back up an in-memory database.');
  const resolved = path.resolve(target);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  if (fs.existsSync(resolved)) throw new Error(`Backup target already exists: ${path.basename(resolved)}`);
  conn.exec(`VACUUM INTO ${sqlString(resolved)}`);
  const result = { path: resolved, bytes: fs.statSync(resolved).size, verified: false };
  if (verify) {
    const source = rowCounts(conn);
    const copy = openDriver(resolved, conn.driver === 'node:sqlite' ? 'node' : conn.driver === 'better-sqlite3' ? 'better' : 'wasm');
    try {
      const check = quickCheck(copy);
      const counts = rowCounts(copy);
      const mismatched = Object.keys(source).filter((name) => source[name] !== counts[name]);
      if (!check.ok) throw new Error(`Backup verification failed: ${check.result}`);
      if (mismatched.length) throw new Error(`Backup verification failed: row counts differ for ${mismatched.join(', ')}`);
      result.verified = true;
      result.tables = Object.keys(counts).length;
      result.rows = Object.values(counts).reduce((sum, n) => sum + n, 0);
    } finally {
      copy.close();
    }
  }
  return result;
}

function backupName(label) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `erebus-${label}-${stamp}.db`;
}

/**
 * Apply pending migrations.
 *
 * Existing databases are backed up (and the backup verified) before the first
 * pending migration runs. Each migration runs in its own transaction and is
 * recorded only when it completes, so an interrupted upgrade resumes at the
 * first unrecorded migration. Row counts of pre-existing tables are compared
 * afterwards; migrations here are additive, so no table may lose rows.
 */
function migrate({ backupDir = config.backupDir, backup = true } = {}) {
  const conn = db();
  ensureMigrationTable(conn);
  const state = migrationState(conn);
  if (state.unknown.length) {
    logger.warn(`Database records migrations this release does not ship: ${state.unknown.join(', ')}. A newer release may have been installed before; data is left untouched.`);
  }
  if (!state.pending.length) return [];

  const existingTables = userTables(conn).filter((name) => name !== 'migrations');
  let backupResult = null;
  if (backup && existingTables.length && openedPath && openedPath !== ':memory:') {
    const target = path.join(backupDir, backupName(`pre-migration-${state.pending[0]}`));
    backupResult = backupTo(target, { conn });
    logger.info(`Pre-migration backup verified: ${backupResult.path} (${backupResult.tables} tables, ${backupResult.rows} rows)`);
  }
  const before = rowCounts(conn, existingTables);

  const ran = [];
  for (const migration of migrationFiles()) {
    if (!state.pending.includes(migration.id)) continue;
    const apply = conn.transaction(() => {
      if (conn.prepare('SELECT 1 FROM migrations WHERE id = ?').get(migration.id)) return false;
      migration.up(conn);
      conn.prepare('INSERT INTO migrations (id, applied_at) VALUES (?, ?)').run(migration.id, Date.now());
      return true;
    });
    if (apply()) ran.push(migration.id);
  }

  const after = rowCounts(conn, existingTables);
  const shrunk = existingTables.filter((name) => (after[name] ?? 0) < (before[name] ?? 0));
  if (shrunk.length) {
    throw new Error(`Migration verification failed: rows decreased in ${shrunk.join(', ')}. Restore ${backupResult?.path || 'the pre-migration backup'} before retrying.`);
  }
  if (ran.length) logger.info(`Migrations applied: ${ran.join(', ')}`);
  return Object.assign(ran, { backup: backupResult, verifiedTables: existingTables.length });
}

module.exports = {
  connect,
  db,
  close,
  isConnected,
  migrate,
  migrationState,
  migrationFiles,
  transaction,
  quickCheck,
  backupTo,
  backupName,
  rowCounts,
  userTables,
  openDriver,
  clean,
};
