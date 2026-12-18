'use strict';

/**
 * Kept for existing imports. Command authorization now lives in
 * security/policies.js (the matrix) and security/authz.js (the decision).
 */
const authz = require('../security/authz');

module.exports = {
  authorizeCommand: authz.authorizeCommand,
  canResolveTicket: authz.canResolveTicket,
  roleProfile: authz.profile,
};
