'use strict';

const crypto = require('node:crypto');

/**
 * Canonicalize Discord component builders and API payloads.
 *
 * `skipAccent` (used only when comparing live payloads) drops the fields Discord
 * always fills in on read-back and the builder never sets:
 *   - the generated component `id`;
 *   - the container's optional `accent_color` (a 6.0.2 panel edited in 6.0.3/6.0.4
 *     kept matching while Discord reported no accent, so it is not design);
 *   - `spoiler: false` on a container (Discord reports the flag, `card()` does not
 *     set it; observed on the live rules panel).
 * Everything a panel actually renders (text, custom_id, labels, styles, options,
 * media, spacing, layout) is still compared, and an explicit accent or spoiler is
 * still compared because it then differs from the live default.
 */
const LIVE_DEFAULTS = new Map([[17, ['id', 'accent_color', 'spoiler']]]);

function canonical(value, skipAccent = false) {
  if (Array.isArray(value)) return value.map((item) => canonical(item, skipAccent));
  if (!value || typeof value !== 'object') return value;
  if (typeof value.toJSON === 'function') return canonical(value.toJSON(), skipAccent);
  const omit = skipAccent ? (LIVE_DEFAULTS.get(Number(value.type)) || ['id']) : ['id'];
  const result = {};
  for (const key of Object.keys(value).filter((name) => !omit.includes(name)).sort()) {
    const item = value[key];
    if (item !== undefined) result[key] = canonical(item, skipAccent);
  }
  return result;
}

/** Canonical JSON for equality checks against live payloads (transport fields removed). */
function shape(value) {
  return JSON.stringify(canonical(value, true));
}

function fingerprint(components) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(canonical(components || [])))
    .digest('hex');
}

module.exports = { canonical, shape, fingerprint };
