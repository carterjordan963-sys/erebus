'use strict';

/**
 * Atomically claims an automation run for one subject. The table's composite
 * primary key makes concurrent gateway events safe; a row can be refreshed
 * only when its configured cooldown has elapsed.
 */
function claimAutomationRun(database, automationId, subjectId, cooldownMs, now = Date.now()) {
  const cooldown = Math.max(0, Math.min(Number(cooldownMs ?? 60_000) || 0, 604_800_000));
  const result = database
    .prepare(`INSERT INTO automation_runs (automation_id, subject_id, created_at) VALUES (?, ?, ?)
      ON CONFLICT (automation_id, subject_id) DO UPDATE SET created_at = excluded.created_at
      WHERE automation_runs.created_at <= ?`)
    .run(automationId, String(subjectId || 'global'), now, now - cooldown);
  return result.changes === 1;
}

module.exports = { claimAutomationRun };
