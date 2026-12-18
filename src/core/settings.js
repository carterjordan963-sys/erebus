'use strict';

/**
 * Per-server settings (guild_settings). Values are stored as JSON; a value
 * that is not valid JSON is returned as the raw string so rows written by
 * older releases stay readable.
 */
const { db } = require('../db/connection');

function decode(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return value ?? fallback;
  }
}

function all(guildId) {
  const out = {};
  for (const row of db().prepare('SELECT key, value FROM guild_settings WHERE guild_id = ?').all(String(guildId))) {
    out[row.key] = decode(row.value, row.value);
  }
  return out;
}

function get(guildId, key, fallback = null) {
  const row = db().prepare('SELECT value FROM guild_settings WHERE guild_id = ? AND key = ?').get(String(guildId), String(key));
  return row ? decode(row.value, fallback) : fallback;
}

function set(guildId, key, value) {
  db().prepare(
    `INSERT INTO guild_settings (guild_id, key, value, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (guild_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(String(guildId), String(key), JSON.stringify(value ?? null), Date.now());
}

function clear(guildId, key) {
  return db().prepare('DELETE FROM guild_settings WHERE guild_id = ? AND key = ?').run(String(guildId), String(key)).changes;
}

/** A list setting as an array of distinct strings (tolerates legacy shapes). */
function list(guildId, key) {
  const value = get(guildId, key, []);
  const items = Array.isArray(value) ? value : value ? [value] : [];
  return [...new Set(items.map(String).filter(Boolean))];
}

module.exports = { all, get, set, clear, list, decode };
