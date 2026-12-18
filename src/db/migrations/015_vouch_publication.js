'use strict';

module.exports = {
  id: '015_vouch_publication',
  up(db) {
    const columns = new Set(db.prepare('PRAGMA table_info(vouches)').all().map((row) => row.name));
    if (!columns.has('published_channel_id')) db.exec('ALTER TABLE vouches ADD COLUMN published_channel_id TEXT');
    if (!columns.has('published_message_id')) db.exec('ALTER TABLE vouches ADD COLUMN published_message_id TEXT');
    db.exec(`CREATE INDEX IF NOT EXISTS idx_vouches_publication ON vouches (guild_id, status, published_channel_id, id DESC);`);
  },
};
