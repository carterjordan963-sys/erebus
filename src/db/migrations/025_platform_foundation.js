'use strict';

/**
 * EREBUS 6.0 platform foundation. Strictly additive: no table is dropped or
 * rewritten and no existing value is changed. New columns are nullable or
 * carry a default that describes historical rows truthfully.
 *
 * Rollback: 5.4.1 ignores every table and column added here, so restoring the
 * 5.4.1 code against this database keeps working. To return the file itself
 * to its pre-6.0 state, restore the verified pre-migration backup.
 */

function columns(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
}

function addColumns(db, table, definitions) {
  const existing = columns(db, table);
  for (const [name, schema] of Object.entries(definitions)) {
    if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${schema}`);
  }
}

module.exports = {
  id: '025_platform_foundation',
  up(db) {
    // Locks carry their own expiry; 5.x purged every lock older than the
    // caller's TTL, so a short-lived claim could delete a longer one.
    addColumns(db, 'action_locks', { expires_at: 'INTEGER' });

    // Managed panels: version/hash-aware reconciliation metadata.
    addColumns(db, 'panels', {
      design_version: 'TEXT',
      renderer_version: 'INTEGER',
      content_hash: 'TEXT',
      status: 'TEXT',
      last_attempt_at: 'INTEGER',
      last_success_at: 'INTEGER',
      last_error_code: 'TEXT',
      last_error_message: 'TEXT',
      privacy: 'TEXT',
      recovery_state: 'TEXT',
    });
    db.exec(`
      CREATE TABLE IF NOT EXISTS panel_deployments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        panel_key TEXT NOT NULL,
        channel_id TEXT,
        message_id TEXT,
        trigger TEXT NOT NULL,
        actor_id TEXT,
        previous_version INTEGER,
        desired_version INTEGER,
        previous_design TEXT,
        desired_design TEXT,
        previous_hash TEXT,
        desired_hash TEXT,
        status TEXT NOT NULL,
        verified INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_panel_deployments_panel ON panel_deployments (guild_id, panel_key, id DESC);
    `);

    // Single-use confirmation sessions bound to guild, user, action and target.
    db.exec(`
      CREATE TABLE IF NOT EXISTS interaction_sessions (
        id TEXT PRIMARY KEY,
        guild_id TEXT,
        user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT,
        payload TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_interaction_sessions_expiry ON interaction_sessions (expires_at);
    `);

    // Command registration evidence.
    db.exec(`
      CREATE TABLE IF NOT EXISTS command_sync_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT NOT NULL,
        guild_id TEXT,
        expected INTEGER NOT NULL,
        registered INTEGER NOT NULL,
        missing TEXT NOT NULL DEFAULT '[]',
        unexpected TEXT NOT NULL DEFAULT '[]',
        ok INTEGER NOT NULL,
        error TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_command_sync_runs_recent ON command_sync_runs (guild_id, id DESC);
    `);

    // Moderation cases: lifecycle and correction history. Historical rows are
    // cases whose Discord action was already applied by 5.x, hence 'applied'.
    addColumns(db, 'cases', {
      status: "TEXT NOT NULL DEFAULT 'applied'",
      resolution: 'TEXT',
      related_case: 'INTEGER',
      discord_ref: 'TEXT',
      error: 'TEXT',
      updated_at: 'INTEGER',
    });
    db.exec(`
      CREATE TABLE IF NOT EXISTS case_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        case_no INTEGER NOT NULL,
        actor_id TEXT, -- NULL when EREBUS acted on its own (expiry, recovery)
        event_type TEXT NOT NULL,
        before_json TEXT,
        after_json TEXT,
        note TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_case_events_case ON case_events (guild_id, case_no, id);
      CREATE INDEX IF NOT EXISTS idx_cases_status ON cases (guild_id, status, kind);
    `);

    // Explicit trust: users exempt from anti-nuke enforcement, managed by owners.
    db.exec(`
      CREATE TABLE IF NOT EXISTS trusted_users (
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        added_by TEXT NOT NULL,
        note TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, user_id)
      );
    `);

    // Message designer: reusable templates and managed (published) messages.
    db.exec(`
      CREATE TABLE IF NOT EXISTS message_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        name TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        footer TEXT,
        tone TEXT NOT NULL DEFAULT 'brand',
        link_label TEXT,
        link_url TEXT,
        created_by TEXT NOT NULL,
        updated_by TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (guild_id, name)
      );
      CREATE TABLE IF NOT EXISTS managed_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        template_id INTEGER REFERENCES message_templates (id) ON DELETE SET NULL,
        channel_id TEXT NOT NULL,
        message_id TEXT,
        content_hash TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        last_error TEXT,
        published_by TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_managed_messages_guild ON managed_messages (guild_id, id DESC);
    `);

    // Role panels reuse the 5.x role_menus tables (created in 002 but never
    // wired to a feature) and gain explicit selection modes and limits.
    addColumns(db, 'role_menus', {
      mode: "TEXT NOT NULL DEFAULT 'toggle'",
      max_roles: 'INTEGER NOT NULL DEFAULT 0',
      required_role_id: 'TEXT',
      content_hash: 'TEXT',
      updated_by: 'TEXT',
    });

    // Temporary roles with restart-safe expiry.
    db.exec(`
      CREATE TABLE IF NOT EXISTS temp_roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        granted_by TEXT NOT NULL,
        reason TEXT,
        expires_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        removed_at INTEGER,
        error TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_temp_roles_due ON temp_roles (status, expires_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_temp_roles_single_active
        ON temp_roles (guild_id, user_id, role_id) WHERE status = 'active';
    `);

    // Application review: decision history and request-more-information state.
    db.exec(`
      CREATE TABLE IF NOT EXISTS application_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        application_id INTEGER NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
        actor_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        note TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_application_events_app ON application_events (application_id, id);
    `);

    // Release bookkeeping (schema owner, last start). Values are informational.
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  },
};
