'use strict';

/**
 * Request-scoped context (correlation id, guild, user, source) carried across
 * awaits with AsyncLocalStorage. The logger reads it so every line written
 * while handling one interaction, event or job shares the same reference.
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const crypto = require('node:crypto');

const storage = new AsyncLocalStorage();

function newId(prefix = 'op') {
  return `${prefix}-${crypto.randomBytes(5).toString('hex')}`;
}

function run(fields, fn) {
  const parent = storage.getStore() || {};
  const store = { ...parent, ...fields };
  if (!store.correlationId) store.correlationId = newId(store.source || 'op');
  return storage.run(store, fn);
}

function current() {
  return storage.getStore() || null;
}

module.exports = { run, current, newId };
