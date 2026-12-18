'use strict';

/**
 * Structured logger.
 *
 * - Text (default) or JSON lines (LOG_FORMAT=json).
 * - Every line carries the active correlation id, guild and user when known.
 * - Bot tokens, webhook URLs and authorization headers are redacted from
 *   messages and details before anything is written.
 * - The most recent warnings and errors are kept in a bounded in-memory ring
 *   for the diagnostics center (already redacted, capped at 50 entries).
 */

const config = require('../config');
const context = require('./context');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[config.logLevel] ?? LEVELS.info;
const DISCORD_TOKEN = /[\w-]{18,}={0,2}\.[\w-]{5,}\.[\w-]{18,}/g;
const WEBHOOK_URL = /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+/gi;
const SECRET_PATTERNS = [
  /(DISCORD_BOT_TOKEN\s*[=:]\s*)[^\s"']+/gi,
  /(DISCORD_TOKEN\s*[=:]\s*)[^\s"']+/gi,
  /(BOT_TOKEN\s*[=:]\s*)[^\s"']+/gi,
  /(Authorization\s*:\s*(?:Bot|Bearer)\s+)[^\s"']+/gi,
];
const RING_SIZE = 50;
const recent = [];
let sink = null;

function redact(value) {
  let text = String(value);
  text = text.replace(DISCORD_TOKEN, '[REDACTED]').replace(WEBHOOK_URL, '[REDACTED_WEBHOOK]');
  if (config.token) text = text.split(config.token).join('[REDACTED]');
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, (_match, prefix) => `${prefix || ''}[REDACTED]`);
  return text;
}

function stringify(value, space = 2) {
  const seen = new WeakSet();
  try {
    return JSON.stringify(value, (_key, item) => {
      if (typeof item === 'bigint') return `${item}n`;
      if (item instanceof Error) {
        return { name: item.name, message: item.message, code: item.code, stack: item.stack };
      }
      if (item && typeof item === 'object') {
        if (seen.has(item)) return '[Circular]';
        seen.add(item);
      }
      return item;
    }, space);
  } catch {
    try { return String(value); } catch { return '[Unserializable log detail]'; }
  }
}

function describeError(error) {
  if (!(error instanceof Error)) return null;
  return {
    name: error.name,
    message: error.message,
    code: error.code ?? error.rawError?.code ?? undefined,
    status: error.status ?? undefined,
  };
}

function remember(entry) {
  recent.push(entry);
  if (recent.length > RING_SIZE) recent.splice(0, recent.length - RING_SIZE);
}

function write(level, message, detail) {
  const severity = LEVELS[level] ?? 0;
  const scope = context.current() || {};
  const at = new Date();
  const safeMessage = redact(message);
  const error = detail instanceof Error ? detail : (detail?.error instanceof Error ? detail.error : null);
  if (severity >= LEVELS.warn) {
    remember({
      level,
      at: at.getTime(),
      message: safeMessage.slice(0, 300),
      correlationId: scope.correlationId || null,
      guildId: scope.guildId || null,
      code: error ? String(describeError(error).code ?? '') || null : null,
    });
  }
  if (severity < threshold) return;
  const stream = severity >= LEVELS.warn ? process.stderr : process.stdout;
  if (config.logFormat === 'json') {
    const record = {
      time: at.toISOString(),
      level,
      msg: safeMessage,
      ...(scope.correlationId ? { cid: scope.correlationId } : {}),
      ...(scope.guildId ? { guild: scope.guildId } : {}),
      ...(scope.userId ? { user: scope.userId } : {}),
      ...(scope.source ? { source: scope.source } : {}),
    };
    if (detail !== undefined && detail !== null) {
      record.detail = detail instanceof Error ? { ...describeError(detail), stack: detail.stack } : detail;
    }
    const line = redact(stringify(record, 0));
    if (sink) sink(level, line); else stream.write(`${line}\n`);
    return;
  }
  const tags = [scope.correlationId, scope.guildId ? `g:${scope.guildId}` : null].filter(Boolean).join(' ');
  const line = `[${at.toISOString()}] ${level.toUpperCase().padEnd(5)} ${tags ? `(${tags}) ` : ''}${safeMessage}`;
  let text = `${line}\n`;
  if (detail !== undefined && detail !== null) {
    const body = detail instanceof Error ? detail.stack || detail.message : stringify(detail);
    text += `${redact(body)}\n`;
  }
  if (sink) sink(level, text.trimEnd()); else stream.write(text);
}

/** Tests may capture output instead of writing to the process streams. */
function setSink(fn) {
  sink = typeof fn === 'function' ? fn : null;
}

function recentProblems(limit = 20) {
  return recent.slice(-Math.max(1, limit)).reverse();
}

module.exports = {
  debug: (m, d) => write('debug', m, d),
  info: (m, d) => write('info', m, d),
  warn: (m, d) => write('warn', m, d),
  error: (m, d) => write('error', m, d),
  redact,
  stringify,
  describeError,
  recentProblems,
  setSink,
  LEVELS,
};
