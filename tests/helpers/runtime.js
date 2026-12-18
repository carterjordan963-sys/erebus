'use strict';

/**
 * Test helper: mount every module manifest once per test process, the way
 * the kernel does at startup, so interaction routes, jobs and gateway
 * listeners exist. Call it after the database is connected.
 */
let mounted = null;

function mountOnce() {
  if (!mounted) mounted = require('../../src/app/kernel').mountModules();
  return mounted;
}

module.exports = { mountOnce };
