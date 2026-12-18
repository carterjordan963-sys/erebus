'use strict';

const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/** "10m", "2h", "1d" → milliseconds. Returns null for anything unusable. */
function parseDuration(input) {
  if (input == null) return null;
  const text = String(input).trim().toLowerCase();
  const match = text.match(/^(\d{1,4})\s*(s|m|h|d|w)?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2] || 'm';
  return amount * UNITS[unit];
}

function formatDuration(ms) {
  if (!ms || ms < 0) return '—';
  const parts = [];
  let left = ms;
  const day = 86_400_000;
  const hour = 3_600_000;
  const minute = 60_000;
  if (left >= day) {
    parts.push(`${Math.floor(left / day)}d`);
    left %= day;
  }
  if (left >= hour) {
    parts.push(`${Math.floor(left / hour)}h`);
    left %= hour;
  }
  if (left >= minute) parts.push(`${Math.floor(left / minute)}m`);
  return parts.join(' ') || '<1m';
}

function truncate(text, max = 1024) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function mentionList(ids) {
  return ids.length ? ids.map((id) => `<@${id}>`).join(', ') : '—';
}

module.exports = { parseDuration, formatDuration, truncate, mentionList };
