'use strict';

/**
 * Gateway event hub.
 *
 * The kernel attaches exactly one discord.js listener per event. Module
 * subscriptions run in priority order inside their own correlation context;
 * a failing subscriber is logged and counted and never prevents the others
 * from running. A subscriber may return STOP to end propagation (AutoMod does
 * this after removing a message, so the message earns no XP).
 */
const logger = require('./logger');
const context = require('./context');

const STOP = Symbol('erebus.events.stop');
const SLOW_MS = 5_000;

function guildOf(args) {
  for (const value of args) {
    const id = value?.guild?.id ?? value?.guildId ?? null;
    if (id) return String(id);
  }
  return null;
}

class EventHub {
  constructor() {
    this.subscriptions = new Map();
    this.stats = new Map();
    this.attached = new Set();
    this.client = null;
  }

  subscribe({ event, handler, priority = 0, label, module = 'core' }) {
    if (!event || typeof handler !== 'function') throw new TypeError('An event subscription needs an event and a handler.');
    const name = label || `${module}:${event}`;
    const list = this.subscriptions.get(event) || [];
    if (list.some((entry) => entry.label === name)) throw new Error(`Duplicate event subscription: ${name}`);
    list.push({ event, handler, priority: Number(priority) || 0, label: name, module });
    list.sort((a, b) => b.priority - a.priority);
    this.subscriptions.set(event, list);
    this.stats.set(name, { event, module, calls: 0, failures: 0, slow: 0, totalMs: 0, lastError: null, lastErrorAt: null });
    if (this.client) this.attachEvent(event);
  }

  attach(client) {
    this.client = client;
    for (const event of this.subscriptions.keys()) this.attachEvent(event);
  }

  attachEvent(event) {
    if (this.attached.has(event)) return;
    this.attached.add(event);
    this.client.on(event, (...args) => {
      this.dispatch(event, args).catch((error) => logger.error(`Event dispatch crashed: ${event}`, error));
    });
  }

  async dispatch(event, args) {
    const list = this.subscriptions.get(event);
    if (!list?.length) return;
    await context.run({ source: 'event', event, guildId: guildOf(args), correlationId: context.newId('ev') }, async () => {
      for (const entry of list) {
        const stat = this.stats.get(entry.label);
        const started = Date.now();
        stat.calls += 1;
        let result;
        try {
          result = await entry.handler(...args);
        } catch (error) {
          stat.failures += 1;
          stat.lastError = String(error?.message || error).slice(0, 200);
          stat.lastErrorAt = Date.now();
          logger.warn(`${entry.label} failed`, error);
        } finally {
          const elapsed = Date.now() - started;
          stat.totalMs += elapsed;
          if (elapsed > SLOW_MS) {
            stat.slow += 1;
            logger.warn(`${entry.label} took ${elapsed}ms`);
          }
        }
        if (result === STOP) break;
      }
    });
  }

  report() {
    return [...this.stats.entries()].map(([label, stat]) => ({
      label,
      ...stat,
      avgMs: stat.calls ? Math.round(stat.totalMs / stat.calls) : 0,
    }));
  }

  events() {
    return [...this.subscriptions.keys()];
  }
}

const hub = new EventHub();

module.exports = { EventHub, hub, STOP, guildOf };
