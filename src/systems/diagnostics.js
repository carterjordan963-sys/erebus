'use strict';

/**
 * Diagnostics: one place that reads the health of the running process, the
 * database, command registration, panels, the scheduler and event handlers.
 * Used by `/diagnostics` and the Control Center's Diagnostics page.
 *
 * Problems recorded while handling another server are never shown to a
 * server's administrators; process-wide problems are shown to bot owners.
 */
const config = require('../config');
const { defineModule } = require('../core/manifest');
const { db } = require('../db/connection');
const connection = require('../db/connection');
const logger = require('../core/logger');
const text = require('../ui/text');

const mod = defineModule('diagnostics', { description: 'Health and diagnostics' });

function kernelStatus() {
  try {
    return require('../app/kernel').status();
  } catch {
    return null;
  }
}

function memory() {
  const usage = process.memoryUsage();
  return { rssMb: Math.round(usage.rss / 1048576), heapMb: Math.round(usage.heapUsed / 1048576) };
}

/** Problems a viewer may see: this server's, plus process-wide ones for bot owners. */
function visibleProblems(guildId, { botOwner = false, limit = 8 } = {}) {
  return logger.recentProblems(50)
    .filter((entry) => (entry.guildId ? String(entry.guildId) === String(guildId) : botOwner))
    .slice(0, limit);
}

function panelCounts(guildId) {
  try {
    const rows = db().prepare('SELECT status, COUNT(*) AS n FROM panels WHERE guild_id = ? AND active = 1 GROUP BY status').all(String(guildId));
    return Object.fromEntries(rows.map((row) => [row.status || 'NOT_SYNCED', row.n]));
  } catch {
    return null;
  }
}

function databaseInfo() {
  const status = kernelStatus();
  let latest = null;
  try {
    latest = db().prepare('SELECT id, applied_at FROM migrations ORDER BY id DESC LIMIT 1').get() || null;
  } catch {
    latest = null;
  }
  return {
    driver: (() => { try { return db().driver; } catch { return 'unavailable'; } })(),
    integrity: status?.integrity || null,
    latestMigration: latest,
    migratedThisStart: status?.migrations || [],
    backupBeforeMigration: status?.migrationBackup ? require('node:path').basename(status.migrationBackup) : null,
  };
}

/** Run a full integrity check now (owner action; may take a moment on large databases). */
function checkDatabase() {
  const started = Date.now();
  const check = connection.quickCheck();
  const counts = connection.rowCounts();
  return {
    ok: check.ok,
    result: check.result,
    tables: Object.keys(counts).length,
    rows: Object.values(counts).reduce((sum, n) => sum + n, 0),
    ms: Date.now() - started,
  };
}

/**
 * Report sections. `detail` picks which parts to include: overview (all,
 * condensed), commands, events, errors, database.
 */
function sections({ client, guild, botOwner = false, detail = 'overview' }) {
  const out = [];
  const status = kernelStatus();
  const mem = memory();
  const want = (part) => detail === 'overview' || detail === part;

  if (detail === 'overview') {
    out.push({ title: 'Process', body: text.facts([
      ['Version', config.version],
      ['Gateway', client?.ws ? `${client.ws.status === 0 ? 'connected' : `status ${client.ws.status}`} · ${Math.round(client.ws.ping)} ms` : 'unavailable'],
      ['Up for', status ? text.duration(status.uptimeMs) : 'unavailable'],
      ['Memory', `${mem.rssMb} MB resident · ${mem.heapMb} MB heap`],
      ['Modules', status ? `${status.modules} modules · ${status.routes} controls · ${status.events} gateway events · ${status.jobs} job kinds` : 'unavailable'],
    ]) });
  }

  if (want('commands')) {
    const registry = require('../core/registry');
    const last = registry.lastSync(guild?.id || null);
    const problems = registry.validate();
    out.push({ title: 'Commands', body: [
      `${registry.all().length} loaded · scope ${config.commandScope}`,
      last
        ? `Last sync ${text.relative(last.created_at)}: ${last.ok ? 'verified' : 'incomplete'} (${last.registered} of ${last.expected} registered)${last.missing.length ? ` · missing ${last.missing.map((name) => `/${name}`).join(', ')}` : ''}${last.unexpected.length ? ` · unexpected ${last.unexpected.map((name) => `/${name}`).join(', ')}` : ''}${last.error ? ` · ${text.truncate(last.error, 200)}` : ''}`
        : 'No sync recorded yet. Commands sync each time EREBUS connects.',
      problems.length ? `Definition problems:\n${text.bullets(problems.slice(0, 6))}` : 'Every command and subcommand has an access policy.',
    ].join('\n') });
  }

  if (detail === 'overview' && guild) {
    const counts = panelCounts(guild.id);
    out.push({ title: 'Managed panels', body: counts === null
      ? 'Unavailable: the panel table could not be read.'
      : Object.keys(counts).length
        ? Object.entries(counts).map(([state, n]) => `${state.toLowerCase().replace(/_/g, ' ')} · ${n}`).join('\n')
        : 'No panels are bound in this server.' });
  }

  if (detail === 'overview' || detail === 'jobs') {
    try {
      const jobs = require('../core/jobs').stats();
      out.push({ title: 'Scheduler', body: [
        text.facts([
          ['State', jobs.running ? `running · last tick ${jobs.lastTickAt ? text.relative(jobs.lastTickAt) : 'not yet'}` : 'stopped'],
          ['Pending', jobs.counts.pending || 0],
          ['Failed', jobs.counts.failed || 0],
          ['Overdue by 5+ minutes', jobs.overdue],
        ]),
        jobs.unhandled.length ? `Jobs with no handler: ${jobs.unhandled.join(', ')}` : '',
        detail === 'jobs' && jobs.failures.length
          ? `Recent failures:\n${jobs.failures.map((job) => `#${job.id} ${job.kind} · ${job.attempts} attempts · ${text.truncate(job.last_error || '', 120)}`).join('\n')}`
          : '',
      ].filter(Boolean).join('\n') });
    } catch (error) {
      out.push({ title: 'Scheduler', body: `Unavailable: ${error.message}` });
    }
  }

  if (want('events')) {
    const report = require('../core/events').hub.report();
    const failing = report.filter((entry) => entry.failures).sort((a, b) => b.failures - a.failures);
    const slow = report.filter((entry) => entry.slow).sort((a, b) => b.slow - a.slow);
    const lines = [];
    if (detail === 'events') {
      lines.push(`${report.length} handlers on ${new Set(report.map((entry) => entry.event)).size} gateway events.`);
      for (const entry of report.sort((a, b) => b.calls - a.calls).slice(0, 15)) {
        lines.push(`${entry.label} · ${entry.calls} calls · ${entry.avgMs} ms avg${entry.failures ? ` · ${entry.failures} failed` : ''}`);
      }
    } else {
      lines.push(failing.length
        ? failing.slice(0, 5).map((entry) => `${entry.label} · ${entry.failures} of ${entry.calls} failed · ${text.truncate(entry.lastError || '', 90)}`).join('\n')
        : 'No handler has failed since start.');
      if (slow.length) lines.push(`Slow handlers (over 5 s): ${slow.slice(0, 3).map((entry) => `${entry.label} ×${entry.slow}`).join(', ')}`);
    }
    out.push({ title: detail === 'events' ? 'Event handlers' : 'Event handlers with failures', body: lines.join('\n') });
  }

  if (want('errors')) {
    const problems = visibleProblems(guild?.id, { botOwner, limit: detail === 'errors' ? 12 : 5 });
    out.push({ title: 'Recent warnings and errors', body: problems.length
      ? problems.map((entry) => `${entry.level} · ${text.relative(entry.at)} · ${text.truncate(entry.message, 140)}${entry.correlationId ? ` · ref ${entry.correlationId}` : ''}`).join('\n')
      : 'None recorded since start.' });
  }

  if (want('database')) {
    const info = databaseInfo();
    out.push({ title: 'Database', body: text.facts([
      ['Driver', info.driver],
      ['Integrity at start', info.integrity ? (info.integrity.ok ? `ok (${text.relative(info.integrity.at)})` : `problems: ${text.truncate(info.integrity.result, 200)}`) : 'not checked yet'],
      ['Schema', info.latestMigration ? `${info.latestMigration.id}` : 'unknown'],
      ['Migrated this start', info.migratedThisStart.length ? info.migratedThisStart.join(', ') : 'nothing pending'],
      ['Backup before migration', info.backupBeforeMigration || (info.migratedThisStart.length ? 'none (new database)' : '—')],
    ]) });
  }

  return out;
}

module.exports = { sections, visibleProblems, checkDatabase, databaseInfo, panelCounts, memory, manifest: mod.manifest };
