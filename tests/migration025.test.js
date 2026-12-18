'use strict';

/**
 * Upgrading a 5.4.1 database to 6.0.
 *
 * A file database is brought to the 5.4.1 schema (migrations 001–024), filled
 * with rows, and then upgraded the way `npm start` / `npm run migrate` does.
 * The upgrade must take a verified backup first, keep every existing row and
 * value, read historical cases truthfully, and be a no-op the second time.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const connection = require('../src/db/connection');

const GUILD = String(10n ** 17n + 7001n);
let dir;

test.beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'erebus-migration-'));
});
test.afterEach(() => {
  connection.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Apply 001–024 only and record them, as a 5.4.1 install would have. */
function build541(file) {
  const conn = connection.connect(file);
  conn.exec('CREATE TABLE IF NOT EXISTS migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
  for (const migration of connection.migrationFiles()) {
    if (migration.id >= '025') continue;
    conn.transaction(() => {
      migration.up(conn);
      conn.prepare('INSERT INTO migrations (id, applied_at) VALUES (?, ?)').run(migration.id, Date.now());
    })();
  }
  return conn;
}

/** Representative 5.4.1 data, written with the 5.4.1 columns only. */
function seed(conn) {
  const now = Date.now() - 86_400_000;
  const set = conn.prepare('INSERT INTO guild_settings (guild_id, key, value, updated_at) VALUES (?, ?, ?, ?)');
  set.run(GUILD, 'channels.support', JSON.stringify(String(10n ** 17n + 7100n)), now);
  set.run(GUILD, 'roles.member', JSON.stringify(String(10n ** 17n + 7200n)), now);
  set.run(GUILD, 'rules.text', JSON.stringify('Be kind.\nNo spam.'), now);
  conn.prepare(`INSERT INTO panels (guild_id, panel_key, channel_id, message_id, version, active, config, created_at, updated_at)
    VALUES (?, 'support', ?, ?, 16, 1, '{}', ?, ?)`).run(GUILD, String(10n ** 17n + 7100n), String(10n ** 17n + 7101n), now, now);
  const kase = conn.prepare(`INSERT INTO cases (guild_id, case_no, kind, user_id, moderator_id, reason, duration_ms, expires_at, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  kase.run(GUILD, 1, 'warn', String(10n ** 17n + 7300n), String(10n ** 17n + 7301n), 'Spam', null, null, 1, now);
  kase.run(GUILD, 2, 'ban', String(10n ** 17n + 7302n), String(10n ** 17n + 7301n), 'Raid', null, null, 1, now);
  conn.prepare(`INSERT INTO jobs (guild_id, kind, run_at, payload, status, created_at, updated_at) VALUES (?, 'moderation.unban', ?, '{}', 'pending', ?, ?)`)
    .run(GUILD, now + 3_600_000, now, now);
  conn.prepare('INSERT INTO action_locks (key, created_at) VALUES (?, ?)').run('legacy-lock', now);
}

test('a 5.4.1 database upgrades with a verified backup and keeps every row and value', () => {
  const file = path.join(dir, 'erebus.db');
  const backups = path.join(dir, 'backups');
  const conn = build541(file);
  seed(conn);
  const tablesBefore = connection.userTables(conn).filter((name) => name !== 'migrations');
  const countsBefore = connection.rowCounts(conn, tablesBefore);
  const caseBefore = conn.prepare('SELECT * FROM cases WHERE guild_id = ? AND case_no = 2').get(GUILD);
  const panelBefore = conn.prepare(`SELECT * FROM panels WHERE guild_id = ? AND panel_key = 'support'`).get(GUILD);

  const ran = connection.migrate({ backupDir: backups });
  assert.deepEqual([...ran], ['025_platform_foundation', '025_ticket_inactivity_window', '026_platform_event_inbox']);

  // Verified backup taken before anything changed.
  assert.ok(ran.backup, 'a pre-migration backup was taken');
  assert.equal(ran.backup.verified, true);
  assert.ok(fs.existsSync(ran.backup.path));
  assert.match(path.basename(ran.backup.path), /^erebus-pre-migration-025_platform_foundation-/);
  const copy = connection.openDriver(ran.backup.path, conn.driver === 'node:sqlite' ? 'node' : conn.driver === 'better-sqlite3' ? 'better' : 'wasm');
  try {
    assert.equal(copy.prepare(`SELECT COUNT(*) AS n FROM migrations WHERE id = '025_platform_foundation'`).get().n, 0, 'the backup is the 5.4.1 state');
    assert.deepEqual(connection.rowCounts(copy, tablesBefore), countsBefore);
  } finally {
    copy.close();
  }

  // Nothing lost, nothing rewritten.
  assert.deepEqual(connection.rowCounts(conn, tablesBefore), countsBefore);
  const caseAfter = conn.prepare('SELECT * FROM cases WHERE guild_id = ? AND case_no = 2').get(GUILD);
  for (const [key, value] of Object.entries(caseBefore)) assert.equal(caseAfter[key], value, `cases.${key} changed`);
  assert.equal(caseAfter.status, 'applied', 'historical cases read as applied, which is what 5.4.1 recorded');
  const panelAfter = conn.prepare(`SELECT * FROM panels WHERE guild_id = ? AND panel_key = 'support'`).get(GUILD);
  for (const [key, value] of Object.entries(panelBefore)) assert.equal(panelAfter[key], value, `panels.${key} changed`);
  assert.equal(panelAfter.design_version, null, 'a 5.x panel has no 6.0 design recorded, so the reconciler will update it');

  // New structures exist; integrity holds.
  for (const table of ['panel_deployments', 'interaction_sessions', 'case_events', 'message_templates', 'managed_messages', 'temp_roles', 'platform_event_inbox']) {
    assert.ok(connection.userTables(conn).includes(table), `${table} was not created`);
  }
  assert.equal(connection.quickCheck(conn).ok, true);
  assert.equal(conn.prepare('PRAGMA foreign_key_check').all().length, 0);
});

test('running the upgrade again is a no-op and takes no second backup', () => {
  const file = path.join(dir, 'erebus.db');
  const backups = path.join(dir, 'backups');
  const conn = build541(file);
  seed(conn);
  connection.migrate({ backupDir: backups });
  const counts = connection.rowCounts(conn);
  const again = connection.migrate({ backupDir: backups });
  assert.equal(again.length, 0);
  assert.equal(fs.readdirSync(backups).length, 1);
  assert.deepEqual(connection.rowCounts(conn), counts);
  assert.deepEqual(connection.migrationState(conn).pending, []);
});

test('a migration that would remove rows is refused and names the backup to restore', () => {
  const file = path.join(dir, 'erebus.db');
  const conn = build541(file);
  seed(conn);
  const migrationsDir = path.join(__dirname, '..', 'src', 'db', 'migrations');
  connection.migrationFiles(migrationsDir); // loads the module so it can be patched
  const resolved = require.resolve(path.join(migrationsDir, '025_platform_foundation.js'));
  const cached = require.cache[resolved];
  const realUp = cached.exports.up;
  cached.exports.up = (db) => {
    realUp(db);
    db.prepare('DELETE FROM cases WHERE case_no = 1').run();
  };
  try {
    assert.throws(() => connection.migrate({ backupDir: path.join(dir, 'backups') }), /rows decreased in cases.*Restore .*erebus-pre-migration/s);
  } finally {
    cached.exports.up = realUp;
  }
});

test('the interrupted-upgrade path resumes at the first unrecorded migration', () => {
  const file = path.join(dir, 'erebus.db');
  const conn = build541(file);
  seed(conn);
  // An install that crashed after 025 ran but before it was recorded would
  // re-run the idempotent 025 migration, record it, then apply the new 026 inbox migration.
  const migration = connection.migrationFiles().find((m) => m.id === '025_platform_foundation');
  conn.transaction(() => migration.up(conn))();
  const ran = connection.migrate({ backupDir: path.join(dir, 'backups') });
  assert.deepEqual([...ran], ['025_platform_foundation', '025_ticket_inactivity_window', '026_platform_event_inbox']);
  assert.equal(connection.quickCheck(conn).ok, true);
});
