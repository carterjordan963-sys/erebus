'use strict';

module.exports = {
  id: '004_job_lock',
  up(db) {
    const columns = db.prepare('PRAGMA table_info(jobs)').all().map((row) => row.name);
    if (!columns.includes('locked_at')) {
      db.exec('ALTER TABLE jobs ADD COLUMN locked_at INTEGER');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_locked ON jobs (status, locked_at)');
  },
};
