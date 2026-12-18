'use strict';

/**
 * The policy matrix is the only place that decides who may run a command.
 * These tests keep it complete and honest against the commands that are
 * actually published: every command and subcommand resolves to a valid
 * policy, and no entry names a command or subcommand that does not exist.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, close, migrate } = require('../src/db/connection');
const authz = require('../src/security/authz');
const policies = require('../src/security/policies');

let registry;
let body;

test.before(() => {
  connect(':memory:');
  migrate({ backup: false });
  const kernel = require('../src/app/kernel');
  require('./helpers/runtime').mountOnce();
  kernel.loadCommands();
  registry = require('../src/core/registry');
  body = registry.payload();
});
test.after(() => close());

const VALID = new Set([...authz.TIER_NAMES, ...policies.SPECIAL, 'user']);

test('every published command has an entry and every subcommand resolves to a valid policy', () => {
  assert.ok(body.length >= 30, `expected the full command set, got ${body.length}`);
  for (const json of body) {
    assert.ok(policies.COMMANDS[json.name], `/${json.name} has no policy entry`);
    const paths = registry.subcommandPaths(json);
    for (const path of paths.length ? paths : ['']) {
      const policy = policies.forCommand(json.name, path);
      assert.ok(policy, `/${json.name} ${path} resolves to no policy`);
      assert.ok(VALID.has(policy), `/${json.name} ${path} uses unknown policy "${policy}"`);
    }
  }
});

test('no policy entry names a command or subcommand that does not exist', () => {
  const published = new Map(body.map((json) => [json.name, registry.subcommandPaths(json)]));
  for (const [name, entry] of Object.entries(policies.COMMANDS)) {
    assert.ok(published.has(name), `policy for /${name}, which is not a published command`);
    assert.ok(entry.default, `/${name} needs a default policy`);
    const paths = published.get(name);
    const leaves = new Set(paths.map((path) => path.split(' ').pop()));
    for (const key of Object.keys(entry)) {
      if (key === 'default') continue;
      assert.ok(paths.includes(key) || leaves.has(key), `/${name} policy lists "${key}", which is not a subcommand`);
      assert.ok(VALID.has(entry[key]), `/${name} ${key} uses unknown policy "${entry[key]}"`);
    }
  }
});

test('high-impact commands keep their floors', () => {
  const floors = [
    ['moderation', 'ban', 'moderator'],
    ['moderation', 'history', 'staff'],
    ['diagnostics', 'database', 'owner'],
    ['backup', 'restore', 'owner'],
    ['purchase', 'payment-configure', 'owner'],
    ['purchase', 'product-edit', 'manager'],
    ['config', 'staff', 'owner'],
    ['ticket', 'transcripts', 'archive'],
    ['help', '', 'everyone'],
    ['control', '', 'admin'],
  ];
  for (const [command, path, expected] of floors) {
    assert.equal(policies.forCommand(command, path), expected, `/${command} ${path}`);
  }
});

test('a subcommand inside a group falls back to its leaf name, then the default', () => {
  assert.equal(policies.forCommand('purchase', 'orders'), 'staff');
  assert.equal(policies.forCommand('moderation', 'group-that-does-not-exist ban'), 'moderator');
  assert.equal(policies.forCommand('not-a-command', ''), null);
});

/**
 * Routes the router lets through without a policy, grouped by the check that
 * applies instead. Public panel controls are open to members by design; the
 * rest check access in their handlers. A new route without a policy fails
 * the test below until it is reviewed and listed here.
 */
const ROUTES_WITHOUT_POLICY = {
  'public panels and member forms': [
    'button:apply:open', 'select:apply:choose', 'modal:apply:submit', 'button:clip:open', 'modal:clip:submit',
    'button:gw:enter', 'button:poll:vote', 'button:store:browse', 'button:store:request', 'select:store:pick',
    'modal:store:checkout', 'button:suggest:open', 'modal:suggest:submit', 'button:suggest:vote',
    'button:support:faq', 'button:support:feedback', 'select:support:article', 'select:ticket:open',
    'button:ticket:openType', 'modal:ticket:intake', 'button:verify:go', 'button:vouch:open', 'button:vouch:browse',
    'select:vouch:target', 'button:vouch:rate', 'modal:vouch:submit',
  ],
  'role panel: required role, managed roles, EREBUS hierarchy': ['select:roles:pick', 'button:roles:clear'],
  'temporary voice: channel owner or Moderator': [
    'button:voice:lock', 'button:voice:hide', 'button:voice:rename', 'modal:voice:renameSubmit', 'button:voice:limit',
    'modal:voice:limitSubmit',
  ],
  'tickets: assertTicketContext, assertTicketParticipant, assertStaff': [
    'button:ticket:claim', 'button:ticket:requestClose', 'button:ticket:cancelCloseRequest', 'button:ticket:closureAccept',
    'button:ticket:closureDeny', 'button:ticket:close', 'button:ticket:closeConfirm', 'button:ticket:closeConfirmed',
    'button:ticket:closeCancel', 'modal:ticket:closeSubmit', 'select:ticket:priority', 'select:ticket:addParticipant',
    'select:ticket:removeParticipant', 'button:ticket:note', 'modal:ticket:noteSubmit',
    'button:ticket:inactivityKeepAlive',
  ],
  'ticket archive readers': ['button:ticket:transcript', 'button:ticket:archive'],
  'review tier of the application form': ['button:apply:approve', 'button:apply:deny'],
  'Staff tier': ['button:vouch:approve', 'button:vouch:deny', 'button:staff:dashboard', 'button:staff:pending', 'button:store:staffOrders'],
  'setup preview: tier and the preview’s own operator': ['button:setup:apply', 'button:setup:staffAccessApply', 'button:setup:cancel'],
  'nickname batch: tier and the batch operator or server owner': ['button:rename:apply', 'button:rename:cancel', 'button:rename:restore'],
  'confirmation session bound to the person, then the panic tier': ['button:sec:panicGo', 'button:sec:recoverGo', 'button:sec:cancel'],
};

test('every component route either declares a valid policy or is a reviewed exception', () => {
  const { routes } = require('../src/core/interactions');
  const reviewed = new Set(Object.values(ROUTES_WITHOUT_POLICY).flat());
  const open = [...routes].filter(([, route]) => !route.policy).map(([key]) => key);
  assert.deepEqual(open.filter((key) => !reviewed.has(key)), [], 'routes without a policy that nobody reviewed');
  assert.deepEqual([...reviewed].filter((key) => !routes.has(key) || routes.get(key).policy), [], 'reviewed exceptions that no longer exist or now have a policy');
  for (const [key, route] of routes) if (route.policy) assert.ok(VALID.has(route.policy), `${key}: unknown policy ${route.policy}`);
  assert.equal(routes.get('modal:tpl:save').policy, 'admin', 'saving a template form rechecks the /template floor');
});

test('the subcommand path is read from the interaction the way Discord sends it', () => {
  const options = (group, sub) => ({ options: { getSubcommandGroup: () => group, getSubcommand: () => sub } });
  assert.equal(policies.subcommandPath(options(null, 'ban')), 'ban');
  assert.equal(policies.subcommandPath(options('escalation', 'set')), 'escalation set');
  assert.equal(policies.subcommandPath(options(null, null)), '');
});
