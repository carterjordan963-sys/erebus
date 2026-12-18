'use strict';

/**
 * Slash-command authorization matrix — the single place that decides who may
 * run which command. Every published command has an entry; `default` covers
 * subcommands that are not listed. Policies:
 *
 *   'everyone'  any member. The command enforces its own per-object rules
 *               (for example "only inside your own ticket").
 *   'archive'   ticket transcript archive readers (security/authz.js).
 *   'senior'    the Moderator lane or the Staff Manager lane, or higher: the
 *               work both shared in 5.x (queues, announcements, reviews).
 *   tier name   that tier or higher: staff < (moderator | manager) < admin < owner.
 *               Moderator and Staff Manager are parallel: neither includes the other.
 *
 * tests/policies.test.js fails when a command or subcommand has no entry, or
 * when an entry names a subcommand that does not exist.
 */

const COMMANDS = Object.freeze({
  access: { default: 'admin', explain: 'staff' },
  announce: { default: 'senior' },
  application: { default: 'admin', pending: 'senior' },
  automation: { default: 'admin' },
  automod: { default: 'admin', status: 'senior', incidents: 'senior' },
  backup: { default: 'admin', restore: 'owner' },
  config: { default: 'admin', view: 'senior', staff: 'owner', 'staff-reset': 'owner' },
  control: { default: 'admin' },
  custom: { default: 'admin' },
  diagnostics: { default: 'admin', database: 'owner' },
  giveaway: { default: 'senior' },
  help: { default: 'everyone' },
  level: { default: 'everyone', config: 'admin', reward: 'admin' },
  moderation: { default: 'moderator', history: 'staff', case: 'staff', profile: 'staff' },
  panels: { default: 'admin', list: 'senior', preview: 'senior', status: 'senior' },
  poll: { default: 'senior' },
  purchase: {
    default: 'manager',
    track: 'everyone',
    catalog: 'staff',
    preview: 'staff',
    orders: 'staff',
    'order-update': 'staff',
    configure: 'owner',
    'payment-configure': 'owner',
    policy: 'owner',
  },
  reminder: { default: 'everyone' },
  rename: { default: 'manager' },
  request: { default: 'staff' },
  rolepanel: { default: 'admin' },
  rules: { default: 'senior' },
  security: {
    default: 'owner',
    status: 'admin',
    incidents: 'admin',
    panic: 'admin',
    recover: 'admin',
    'trust-list': 'admin',
  },
  server: { default: 'admin' },
  setup: {
    default: 'admin',
    all: 'owner',
    'access-map': 'owner',
    'archive-access': 'owner',
    'ticket-route': 'owner',
    'ticket-policy': 'owner',
  },
  staff: {
    default: 'staff',
    pending: 'senior',
    member: 'senior',
    note: 'senior',
    notes: 'senior',
    publish: 'admin',
    logs: 'admin',
    transcripts: 'archive',
  },
  starboard: { default: 'admin' },
  suggestion: { default: 'senior' },
  support: {
    default: 'staff',
    faq: 'everyone',
    'faq-add': 'manager',
    'macro-add': 'manager',
    'faq-remove': 'admin',
    'macro-remove': 'admin',
    sla: 'admin',
  },
  template: { default: 'admin' },
  temprole: { default: 'manager', list: 'senior' },
  ticket: {
    default: 'staff',
    'close-request': 'staff',
    'close-cancel': 'everyone',
    transcripts: 'archive',
    transcript: 'archive',
    status: 'senior',
    inactivity: 'admin',
  },
  voice: { default: 'admin' },
  vouch: { default: 'senior', check: 'everyone', 'review-channel': 'admin' },
  welcome: { default: 'admin' },
});

const SPECIAL = new Set(['everyone', 'archive', 'senior']);

/** The subcommand path of an interaction: "sub" or "group sub" or "". */
function subcommandPath(interaction) {
  const group = interaction?.options?.getSubcommandGroup?.(false) || '';
  const sub = interaction?.options?.getSubcommand?.(false) || '';
  return [group, sub].filter(Boolean).join(' ');
}

function forCommand(name, path = '') {
  const entry = COMMANDS[name];
  if (!entry) return null;
  if (path && Object.hasOwn(entry, path)) return entry[path];
  const last = String(path).split(' ').pop();
  if (last && Object.hasOwn(entry, last) && last !== 'default') return entry[last];
  return entry.default;
}

module.exports = { COMMANDS, SPECIAL, forCommand, subcommandPath };
