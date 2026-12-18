'use strict';

/**
 * Module manifests.
 *
 * A module declares what it contributes — component routes, gateway event
 * subscriptions, scheduled job kinds, managed panels and ready hooks — and the
 * kernel wires every manifest explicitly at startup. Requiring a module never
 * registers anything by itself, so a module can be loaded in isolation (tests,
 * scripts) and the kernel can report exactly what each module provides.
 */

const MODULE_NAME = /^[a-z][a-zA-Z0-9-]{1,40}$/;
const ROUTE_PART = /^[A-Za-z0-9_-]{1,32}$/;

function defineModule(name, { description = '' } = {}) {
  if (!MODULE_NAME.test(String(name))) throw new TypeError(`Invalid module name: ${name}`);
  const manifest = {
    name,
    description,
    routes: [],
    events: [],
    jobs: [],
    panels: [],
    ready: [],
  };

  const route = (kind) => (domain, action, run, options = {}) => {
    if (!ROUTE_PART.test(String(domain)) || !ROUTE_PART.test(String(action))) {
      throw new TypeError(`Invalid ${kind} route e3:${domain}:${action} in module ${name}`);
    }
    if (typeof run !== 'function') throw new TypeError(`Route e3:${domain}:${action} in module ${name} needs a handler`);
    manifest.routes.push({ kind, domain, action, run, policy: options.policy ?? null, module: name });
    return api;
  };

  const api = {
    name,
    manifest,
    button: route('button'),
    select: route('select'),
    modal: route('modal'),
    /** Subscribe to a discord.js gateway event. Higher priority runs first. */
    on(event, handler, { priority = 0, label } = {}) {
      if (typeof handler !== 'function') throw new TypeError(`Event ${event} in module ${name} needs a handler`);
      manifest.events.push({ event, handler, priority, label: label || `${name}:${event}`, module: name });
      return api;
    },
    /** Register the handler for a persistent scheduled job kind. */
    job(kind, handler) {
      if (typeof handler !== 'function') throw new TypeError(`Job ${kind} in module ${name} needs a handler`);
      manifest.jobs.push({ kind, handler, module: name });
      return api;
    },
    panel(definition) {
      manifest.panels.push(definition);
      return api;
    },
    /** Runs once after the gateway is ready (after commands and jobs are up). */
    onReady(run, { label, order = 100 } = {}) {
      manifest.ready.push({ run, label: label || `${name}:ready`, order, module: name });
      return api;
    },
  };
  return api;
}

function isManifest(value) {
  return Boolean(value && typeof value === 'object' && typeof value.name === 'string'
    && Array.isArray(value.routes) && Array.isArray(value.events) && Array.isArray(value.jobs));
}

/** Plain summary for diagnostics and tests. */
function summarize(manifest) {
  return {
    name: manifest.name,
    routes: manifest.routes.map((r) => `${r.kind}:e3:${r.domain}:${r.action}`),
    events: manifest.events.map((e) => e.label),
    jobs: manifest.jobs.map((j) => j.kind),
    panels: manifest.panels.map((p) => p.key),
    ready: manifest.ready.map((r) => r.label),
  };
}

module.exports = { defineModule, isManifest, summarize };
