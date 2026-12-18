'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../src/config');
const logger = require('../src/core/logger');

const fakeToken = [Buffer.from(String(10n ** 17n + 123n)).toString('base64url'), 'abcdef', 'x'.repeat(24)].join('.');

test('logger removes bare and labeled credential-shaped tokens', () => {
  assert.equal(logger.redact(`Token ${fakeToken}`), 'Token [REDACTED]');
  assert.equal(logger.redact(`Authorization: Bot ${fakeToken}`), 'Authorization: Bot [REDACTED]');
});

test('token resolution accepts dedicated bot-token variables', () => {
  const old = process.env.DISCORD_BOT_TOKEN;
  process.env.DISCORD_BOT_TOKEN = fakeToken;
  try {
    assert.deepEqual(config.resolveToken(), { token: fakeToken, source: 'DISCORD_BOT_TOKEN' });
  } finally {
    if (old === undefined) delete process.env.DISCORD_BOT_TOKEN;
    else process.env.DISCORD_BOT_TOKEN = old;
  }
});

test('token resolution ignores unrelated update and package variables', () => {
  const names = ['DISCORD_BOT_TOKEN', 'DISCORD_TOKEN', 'BOT_TOKEN', 'TOKEN', 'GIT_ACCESS_TOKEN', 'AUTO_UPDATE', 'NODE_PACKAGES'];
  const old = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  process.env.TOKEN = fakeToken;
  process.env.GIT_ACCESS_TOKEN = fakeToken;
  process.env.AUTO_UPDATE = fakeToken;
  process.env.NODE_PACKAGES = fakeToken;
  try {
    assert.deepEqual(config.resolveToken(), { token: '', source: null });
  } finally {
    for (const name of names) {
      if (old[name] === undefined) delete process.env[name];
      else process.env[name] = old[name];
    }
  }
});
