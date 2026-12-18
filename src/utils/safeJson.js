'use strict';

/**
 * One guarded JSON reader for database rows. A corrupted or legacy payload must
 * degrade to its fallback instead of crashing a member-facing interaction.
 */
function parse(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

module.exports = { parse };
