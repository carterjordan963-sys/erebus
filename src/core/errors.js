'use strict';

/**
 * Error vocabulary shared by every module.
 *
 * UserError and its subclasses are *expected* outcomes: their message is
 * written for the person who triggered the action and is shown verbatim.
 * Anything else is an unexpected failure: it is logged with its correlation
 * id and the person sees a reference instead of internal details.
 */

class ErebusError extends Error {
  constructor(message, { code = 'EREBUS_ERROR', cause, detail } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'ErebusError';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

/** Expected, user-facing failure. The router shows `.message` verbatim. */
class UserError extends ErebusError {
  constructor(message, options = {}) {
    super(message, { code: 'USER_ERROR', ...options });
    this.name = 'UserError';
    this.expected = true;
  }
}

class AuthorizationError extends UserError {
  constructor(message, { policy, missing, ...options } = {}) {
    super(message, { code: 'FORBIDDEN', ...options });
    this.name = 'AuthorizationError';
    this.policy = policy || null;
    this.missing = missing || null;
  }
}

class ValidationError extends UserError {
  constructor(message, options = {}) {
    super(message, { code: 'INVALID_INPUT', ...options });
    this.name = 'ValidationError';
  }
}

class ConflictError extends UserError {
  constructor(message, options = {}) {
    super(message, { code: 'CONFLICT', ...options });
    this.name = 'ConflictError';
  }
}

/** Discord rejected or could not complete an operation. */
class DiscordActionError extends ErebusError {
  constructor(message, { cause, operation } = {}) {
    super(message, { code: 'DISCORD_ACTION_FAILED', cause });
    this.name = 'DiscordActionError';
    this.operation = operation || null;
    this.discordCode = cause?.code ?? cause?.rawError?.code ?? null;
    this.httpStatus = cause?.status ?? null;
  }
}

const DISCORD_CODES = Object.freeze({
  UNKNOWN_CHANNEL: 10003,
  UNKNOWN_GUILD: 10004,
  UNKNOWN_MEMBER: 10007,
  UNKNOWN_MESSAGE: 10008,
  UNKNOWN_ROLE: 10011,
  UNKNOWN_USER: 10013,
  UNKNOWN_INTERACTION: 10062,
  MISSING_ACCESS: 50001,
  CANNOT_SEND_TO_USER: 50007,
  MISSING_PERMISSIONS: 50013,
  INVALID_FORM_BODY: 50035,
  ALREADY_ACKNOWLEDGED: 40060,
});

function discordCode(error) {
  const value = error?.code ?? error?.rawError?.code;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function isTransient(error) {
  const status = Number(error?.status ?? error?.httpStatus ?? 0);
  if (status === 429 || status >= 500) return true;
  const code = String(error?.code || '');
  return ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'AbortError'].includes(code)
    || error?.name === 'AbortError';
}

module.exports = {
  ErebusError,
  UserError,
  AuthorizationError,
  ValidationError,
  ConflictError,
  DiscordActionError,
  DISCORD_CODES,
  discordCode,
  isTransient,
};
