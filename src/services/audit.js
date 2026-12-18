'use strict';

const { db } = require('../db/connection');
const logger = require('../core/logger');
const { setting } = require('./permissions');

/** Structured audit trail plus optional channel mirroring. */
function record({ guildId, kind, actorId, targetId, channelId, detail = {}, at = Date.now() }, database = db()) {
  database
    .prepare(
      `INSERT INTO audit_log (guild_id, kind, actor_id, target_id, channel_id, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(guildId, kind, actorId ?? null, targetId ?? null, channelId ?? null, JSON.stringify(detail), at);
}

/**
 * Mirror an event into a logging channel when one is configured for that kind.
 * Missing channels are not an error: logging is best-effort by design.
 */
async function mirror(client, guildId, kind, embed) {
  const channelId = setting(guildId, `logging.${kind}`, null) || setting(guildId, 'logging.default', null);
  if (!channelId) return;
  try {
    const channel = await client.channels.fetch(String(channelId)).catch(() => null);
    if (!channel?.isTextBased?.()) return;
    await channel.send({ embeds: [embed], allowedMentions: { parse: [], repliedUser: false } });
  } catch (error) {
    logger.warn(`Audit mirror failed for ${kind}`, error);
  }
}

async function emit(client, { guildId, kind, embed, actorId, targetId, channelId, detail }) {
  record({ guildId, kind, actorId, targetId, channelId, detail });
  await mirror(client, guildId, kind, embed);
}

function recent(guildId, limit = 10) {
  return db()
    .prepare('SELECT * FROM audit_log WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
    .all(guildId, limit);
}

module.exports = { record, mirror, emit, recent };
