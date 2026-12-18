'use strict';

/**
 * Interaction router.
 *
 * Component ids keep the 3.x namespace `e3:<domain>:<action>[:args]`, so
 * controls on messages that are already posted keep working. Routes come
 * from module manifests; a route may declare a policy that is checked before
 * its handler runs. Slash commands are checked against the central policy
 * matrix (security/policies.js) before they execute.
 *
 * Every interaction runs in its own correlation context. Expected failures
 * (UserError) are shown verbatim; Discord permission failures are explained;
 * anything else is logged with its reference and the person sees only that
 * reference. There is no pre-emptive "too old" drop: a skewed host clock no
 * longer causes fresh clicks to be ignored.
 */
const logger = require('./logger');
const context = require('./context');
const { UserError, discordCode, DISCORD_CODES } = require('./errors');
const presentation = require('../ui/presentation');
const layouts = require('../ui/layouts');
const ui = require('../ui/components');

const routes = new Map();
const metrics = new Map();

function cid(domain, action, ...args) {
  return ['e3', domain, action, ...args.flat().filter((v) => v !== undefined && v !== null)].join(':');
}

function parse(id) {
  const parts = String(id || '').split(':');
  if (parts[0] !== 'e3' || parts.length < 3) return null;
  return { domain: parts[1], action: parts[2], args: parts.slice(3) };
}

function register({ kind, domain, action, run, policy = null, module = 'legacy' }) {
  if (!['button', 'select', 'modal'].includes(kind)) throw new TypeError(`Unknown route kind: ${kind}`);
  if (typeof run !== 'function') throw new TypeError(`Route e3:${domain}:${action} has no handler`);
  const key = `${kind}:${domain}:${action}`;
  if (routes.has(key)) throw new Error(`Duplicate interaction route: ${key} (${routes.get(key).module} and ${module})`);
  routes.set(key, { kind, domain, action, run, policy, module });
}

function on(kind, domain, action, run, options = {}) {
  register({ kind, domain, action, run, policy: options.policy ?? null, module: options.module || 'legacy' });
}
const onButton = (domain, action, run, options) => on('button', domain, action, run, options);
const onSelect = (domain, action, run, options) => on('select', domain, action, run, options);
const onModal = (domain, action, run, options) => on('modal', domain, action, run, options);

/** Reply, edit or follow up depending on the interaction's state. */
async function respond(interaction, payload = {}) {
  const body = typeof payload === 'string' ? { content: payload } : { ...payload };
  if (body.ephemeral === undefined && !(Number(body.flags || 0) & ui.FLAGS.EPHEMERAL)) body.ephemeral = true;
  if (!body.allowedMentions) body.allowedMentions = { parse: [], repliedUser: false };
  if (interaction.deferred && !interaction.replied) return interaction.editReply(body);
  if (interaction.replied) return interaction.followUp(body);
  return interaction.reply(body);
}

function feedback(tone, title, body, footer) {
  return layouts.noticeMessage({ tone, title, body, footer }, { ephemeral: true });
}

function makeContext(interaction, args = []) {
  return {
    interaction,
    args,
    client: interaction.client,
    reply: (payload) => respond(interaction, payload),
    error: (message, title = 'That did not work') => respond(interaction, feedback('danger', title, message)),
    success: (message, title = 'Done') => respond(interaction, feedback('success', title, message)),
    notice: (options) => respond(interaction, layouts.noticeMessage(options, { ephemeral: true })),
  };
}

let registryRef = null;
let authzRef = null;
const registry = () => { registryRef ||= require('./registry'); return registryRef; };
const authz = () => { authzRef ||= require('../security/authz'); return authzRef; };

function kindOf(interaction) {
  if (interaction.isButton?.()) return 'button';
  if (interaction.isAnySelectMenu?.()) return 'select';
  if (interaction.isModalSubmit?.()) return 'modal';
  return null;
}

function labelOf(interaction) {
  if (interaction.isChatInputCommand?.()) {
    const group = interaction.options?.getSubcommandGroup?.(false);
    const sub = interaction.options?.getSubcommand?.(false);
    return `/${[interaction.commandName, group, sub].filter(Boolean).join(' ')}`;
  }
  if (interaction.isAutocomplete?.()) return `autocomplete /${interaction.commandName}`;
  const parsed = parse(interaction.customId);
  return parsed ? `${kindOf(interaction)} e3:${parsed.domain}:${parsed.action}` : `${kindOf(interaction) || 'interaction'} (foreign)`;
}

function record(label, elapsed, error) {
  const entry = metrics.get(label) || { calls: 0, failures: 0, totalMs: 0, maxMs: 0, lastError: null };
  entry.calls += 1;
  entry.totalMs += elapsed;
  entry.maxMs = Math.max(entry.maxMs, elapsed);
  if (error) {
    entry.failures += 1;
    entry.lastError = String(error?.message || error).slice(0, 160);
  }
  metrics.set(label, entry);
}

async function dispatch(interaction) {
  if (interaction.isChatInputCommand?.()) {
    const command = registry().get(interaction.commandName);
    if (!command) throw new UserError('This command is not part of this EREBUS release. Run /help for the current list.');
    authz().authorizeCommand(interaction);
    await command.execute({ interaction, client: interaction.client });
    return;
  }
  if (interaction.isAutocomplete?.()) {
    const command = registry().get(interaction.commandName);
    if (typeof command?.autocomplete === 'function') await command.autocomplete({ interaction, client: interaction.client });
    else await interaction.respond([]).catch(() => {});
    return;
  }
  const kind = kindOf(interaction);
  if (!kind) return;
  const parsed = parse(interaction.customId);
  if (!parsed) {
    logger.debug(`Ignoring a component outside the EREBUS namespace: ${String(interaction.customId).slice(0, 60)}`);
    return;
  }
  const route = routes.get(`${kind}:${parsed.domain}:${parsed.action}`);
  if (!route) {
    logger.warn(`No route for ${kind} e3:${parsed.domain}:${parsed.action}`);
    throw new UserError('This control belongs to an older panel. Open the current panel, or run /help.');
  }
  if (route.policy) authz().authorizeRoute(interaction, route.policy);
  await route.run(makeContext(interaction, parsed.args));
}

async function show(interaction, payload) {
  const mode = presentation.modeOf(interaction);
  if (interaction.deferred && !interaction.replied) {
    // A deferred reply is ours to complete; a deferred update acknowledged
    // the panel itself, which must stay unchanged.
    if (mode === 'update') return interaction.followUp(payload);
    return interaction.editReply(payload);
  }
  if (interaction.replied) return interaction.followUp(payload);
  return interaction.reply(payload);
}

function explainDiscordFailure(error) {
  const code = discordCode(error);
  if (code === DISCORD_CODES.MISSING_PERMISSIONS) return 'EREBUS is missing a Discord permission for this. Check its role permissions and the channel overrides, then try again.';
  if (code === DISCORD_CODES.MISSING_ACCESS) return 'EREBUS cannot see the channel or resource this needs. Check that its role can view the channel.';
  if (code === DISCORD_CODES.UNKNOWN_CHANNEL) return 'A channel this action uses no longer exists. Update the setting that points to it.';
  if (code === DISCORD_CODES.UNKNOWN_ROLE) return 'A role this action uses no longer exists. Update the setting that points to it.';
  if (code === DISCORD_CODES.UNKNOWN_MESSAGE) return 'The message this action refers to was deleted.';
  if (code === DISCORD_CODES.CANNOT_SEND_TO_USER) return 'That member does not accept direct messages from this server.';
  return null;
}

async function fail(interaction, error, label, correlationId) {
  const code = discordCode(error);
  if (code === DISCORD_CODES.UNKNOWN_INTERACTION || code === DISCORD_CODES.ALREADY_ACKNOWLEDGED) {
    const age = Date.now() - (interaction.createdTimestamp || Date.now());
    logger.warn(`${label} could not be answered (Discord ${code}, ${age}ms after creation)`);
    return;
  }
  let payload;
  if (error?.expected) {
    const forbidden = error.code === 'FORBIDDEN';
    payload = feedback(forbidden ? 'warning' : 'warning', forbidden ? 'Not available to you' : 'Action unavailable', error.message);
  } else {
    const explained = explainDiscordFailure(error);
    if (explained) {
      logger.warn(`${label} failed: Discord ${code}`, error);
      payload = feedback('danger', 'Discord refused this action', explained, `Reference ${correlationId}`);
    } else {
      logger.error(`${label} failed`, error);
      payload = feedback('danger', 'Something went wrong', 'The action could not be completed. Nothing further was changed after the failure. If it keeps happening, share the reference below with the server owner.', `Reference ${correlationId}`);
    }
  }
  await show(interaction, payload).catch((sendError) => {
    logger.warn(`Could not show the failure for ${label}`, sendError);
  });
}

async function handle(interaction) {
  const correlationId = context.newId('ix');
  return context.run({
    source: 'interaction',
    correlationId,
    guildId: interaction.guildId || null,
    userId: interaction.user?.id || null,
  }, async () => {
    presentation.install(interaction);
    const label = labelOf(interaction);
    const started = Date.now();
    try {
      await dispatch(interaction);
      record(label, Date.now() - started, null);
    } catch (error) {
      record(label, Date.now() - started, error);
      await fail(interaction, error, label, correlationId);
    }
  });
}

/** Wire every route a module manifest declares. */
function mount(manifest) {
  for (const route of manifest.routes || []) register({ ...route, module: manifest.name });
}

/**
 * Read-only view for 5.x callers that looked up handler functions by key.
 * Calling a handler this way skips the route's policy check, so only tests
 * use it; the gateway always goes through dispatch().
 */
const handlers = Object.freeze({
  get: (key) => routes.get(key)?.run,
  has: (key) => routes.has(key),
  keys: () => routes.keys(),
  get size() { return routes.size; },
});

function report() {
  return [...metrics.entries()].map(([label, entry]) => ({
    label,
    ...entry,
    avgMs: entry.calls ? Math.round(entry.totalMs / entry.calls) : 0,
  })).sort((a, b) => b.calls - a.calls);
}

module.exports = {
  cid,
  parse,
  on,
  onButton,
  onSelect,
  onModal,
  register,
  mount,
  handle,
  dispatch,
  respond,
  makeContext,
  report,
  routes,
  handlers,
};
