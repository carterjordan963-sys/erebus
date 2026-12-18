'use strict';

/**
 * Response presentation, installed on every interaction by the router.
 *
 * 1. `ephemeral: true` becomes the Ephemeral flag (the option is deprecated).
 * 2. Classic embed replies become Components V2 containers whenever the
 *    message being written is new, is the interaction's own reply, or is
 *    already V2 or ephemeral. A *public classic* message that is being
 *    updated stays classic, so code that later edits it with embeds keeps
 *    working. Payloads with files, polls or stickers are never converted.
 * 3. Every V2 payload is checked against Discord's limits before sending.
 *
 * The effect: one consistent V2 design for every reply without rewriting
 * each feature's response code, and no V2/legacy mixing errors.
 */
const ui = require('./components');
const layouts = require('./layouts');

const FLAGS = ui.FLAGS;
const STATE = Symbol('erebus.presentation');

function flagsOf(value) {
  const raw = value?.bitfield ?? value ?? 0;
  try { return Number(raw) || 0; } catch { return 0; }
}

function sourceKind(interaction) {
  const flags = flagsOf(interaction?.message?.flags);
  if (flags & FLAGS.IS_COMPONENTS_V2) return 'v2';
  if (flags & FLAGS.EPHEMERAL) return 'ephemeral';
  return 'classic';
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && typeof value.toJSON !== 'function';
}

function hasV2(body) {
  return Boolean(flagsOf(body.flags) & FLAGS.IS_COMPONENTS_V2) || ui.isV2Layout(body.components);
}

function convertible(body) {
  if (body.files?.length || body.attachments?.length || body.poll || body.stickers?.length) return false;
  return true;
}

/** Build V2 components from a classic payload (content + embeds + rows). */
function toV2Components(body) {
  const embeds = body.embeds || [];
  const rows = (body.components || []).map(ui.json).filter((row) => row?.type === ui.TYPES.ACTION_ROW);
  const out = [];
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (content) out.push(ui.textDisplay(content.slice(0, 2000)));
  let budget = 4000 - content.length;
  for (const embed of embeds) {
    const container = layouts.fromEmbed(embed, { budget });
    if (!container) return null;
    budget -= ui.textLength([container]);
    out.push(container);
  }
  out.push(...rows);
  if (!out.length) return null;
  if (ui.validate({ components: out }).length) return null;
  return out;
}

/**
 * Prepare one payload. `target` describes the message being written:
 * 'new' (reply / followUp), 'own' (editing a deferred reply),
 * or the source message kind for updates ('v2' | 'ephemeral' | 'classic').
 */
function prepare(options, { target, editing = false, ephemeralDefault = false } = {}) {
  if (typeof options === 'string') {
    if (target === 'v2') return prepare({ content: options }, { target, editing });
    return editing ? options : { content: options, flags: ephemeralDefault ? FLAGS.EPHEMERAL : undefined };
  }
  if (!isPlainObject(options)) return options;
  const body = { ...options };
  let flags = flagsOf(body.flags);
  if (Object.hasOwn(body, 'ephemeral')) {
    if (body.ephemeral && !editing) flags |= FLAGS.EPHEMERAL;
    delete body.ephemeral;
  }
  if (editing) flags &= ~FLAGS.EPHEMERAL;

  if (hasV2(body)) {
    flags |= FLAGS.IS_COMPONENTS_V2;
    if (editing && target !== 'v2') {
      body.content = null;
      body.embeds = [];
    } else {
      delete body.content;
      delete body.embeds;
    }
    body.flags = flags;
    ui.assertValid(body, 'reply');
    return body;
  }

  const hasEmbeds = Array.isArray(body.embeds) && body.embeds.length > 0;
  const canConvert = convertible(body) && (hasEmbeds || target === 'v2')
    && ['new', 'own', 'v2', 'ephemeral'].includes(target);
  if (canConvert) {
    const components = toV2Components(body);
    if (components) {
      const converted = { ...body, components, flags: flags | FLAGS.IS_COMPONENTS_V2 };
      if (editing) {
        converted.content = null;
        converted.embeds = [];
      } else {
        delete converted.content;
        delete converted.embeds;
      }
      if (!converted.allowedMentions) converted.allowedMentions = { parse: [] };
      return converted;
    }
  }
  if (flags) body.flags = flags; else delete body.flags;
  return body;
}

function wrap(interaction, name, factory) {
  const original = interaction[name];
  if (typeof original !== 'function') return;
  interaction[name] = factory(original.bind(interaction));
}

function install(interaction) {
  if (!interaction || interaction[STATE]) return interaction;
  const state = { mode: null };
  Object.defineProperty(interaction, STATE, { value: state });

  wrap(interaction, 'deferReply', (original) => (options = {}) => {
    state.mode = 'reply';
    return original(prepare(options, { target: 'new' }));
  });
  wrap(interaction, 'deferUpdate', (original) => (options) => {
    state.mode = 'update';
    return original(options);
  });
  wrap(interaction, 'reply', (original) => (options) => {
    state.mode = state.mode || 'reply';
    return original(prepare(options, { target: 'new' }));
  });
  wrap(interaction, 'followUp', (original) => (options) => original(prepare(options, { target: 'new' })));
  wrap(interaction, 'editReply', (original) => (options) => {
    const target = state.mode === 'update' ? sourceKind(interaction) : 'own';
    return original(prepare(options, { target, editing: true }));
  });
  wrap(interaction, 'update', (original) => (options) => {
    state.mode = 'update';
    return original(prepare(options, { target: sourceKind(interaction), editing: true }));
  });
  return interaction;
}

function modeOf(interaction) {
  return interaction?.[STATE]?.mode || null;
}

module.exports = { install, prepare, sourceKind, toV2Components, modeOf };
