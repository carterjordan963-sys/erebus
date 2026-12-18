'use strict';

function snapshotOverwrite(overwrite) {
  if (!overwrite) return { exists: false, allow: '0', deny: '0' };
  const allow = overwrite.allow?.bitfield ?? overwrite.allow ?? 0n;
  const deny = overwrite.deny?.bitfield ?? overwrite.deny ?? 0n;
  return { exists: true, allow: BigInt(allow).toString(), deny: BigInt(deny).toString() };
}

function parseSnapshot(value) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      exists: Boolean(parsed.exists),
      allow: BigInt(parsed.allow ?? 0).toString(),
      deny: BigInt(parsed.deny ?? 0).toString(),
    };
  } catch {
    return null;
  }
}

function sameSnapshot(left, right) {
  const a = parseSnapshot(left);
  const b = parseSnapshot(right);
  return Boolean(a && b && a.exists === b.exists && a.allow === b.allow && a.deny === b.deny);
}

/** Build a complete PermissionOverwriteOptions map that restores explicit allow/deny bits. */
function toOverwriteOptions(snapshot, permissionFlags) {
  const state = parseSnapshot(snapshot);
  if (!state) throw new TypeError('Invalid permission-overwrite snapshot.');
  const allow = BigInt(state.allow);
  const deny = BigInt(state.deny);
  const options = {};
  const seen = new Set();
  for (const [name, rawBit] of Object.entries(permissionFlags || {})) {
    const bit = BigInt(rawBit);
    const key = bit.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    options[name] = (allow & bit) === bit ? true : (deny & bit) === bit ? false : null;
  }
  return options;
}

function overwriteKey(channelId, targetId) {
  return `${String(channelId)}:${String(targetId)}`;
}

function projectOverwrite(current, changes, flags) {
  let allow = BigInt(current.allow);
  let deny = BigInt(current.deny);
  for (const [key, state] of Object.entries(changes)) {
    const bit = flags[key];
    allow = state === true ? allow | bit : allow & ~bit;
    deny = state === false ? deny | bit : deny & ~bit;
  }
  return { exists: current.exists || Boolean(allow || deny), allow: allow.toString(), deny: deny.toString() };
}

module.exports = { snapshotOverwrite, parseSnapshot, sameSnapshot, toOverwriteOptions, overwriteKey, projectOverwrite };
