'use strict';

/**
 * Managed panel reconciler.
 *
 * Desired state is the panel definition rendered now. Each panel row stores
 * the content hash, design version and renderer version it was last
 * published with. A panel is edited when any of those differ, when its
 * message is not Components V2, or when forced — and left alone otherwise.
 * (5.x compared only a version number, so a changed design or stale live
 * numbers were reported "ok" while the old message stayed in place.)
 *
 * After an edit the message is read back and its fingerprint (text, controls
 * and ids) compared with what was sent, so UPDATED records whether Discord
 * really shows the new design. Every attempt is written to panel_deployments
 * with its status and exact error.
 */
const crypto = require('node:crypto');
const { db } = require('../db/connection');
const logger = require('../core/logger');
const locks = require('../core/locks');
const settings = require('../core/settings');
const { discordCode, DISCORD_CODES, isTransient } = require('../core/errors');
const { DESIGN_VERSION, RENDERER_VERSION } = require('../ui/tokens');
const ui = require('../ui/components');
const privacy = require('./privacy');
const definitions = require('./definitions');
const componentFingerprint = require('../ui/fingerprint').fingerprint;
const { shape } = require('../ui/fingerprint');

const STATUS = Object.freeze({
  CURRENT: 'CURRENT',
  UPDATE_REQUIRED: 'UPDATE_REQUIRED',
  UPDATE_IN_PROGRESS: 'UPDATE_IN_PROGRESS',
  UPDATED: 'UPDATED',
  CREATED: 'CREATED',
  ACCESS_DENIED: 'ACCESS_DENIED',
  DESTINATION_INVALID: 'DESTINATION_INVALID',
  MESSAGE_DELETED: 'MESSAGE_DELETED',
  DUPLICATE_DETECTED: 'DUPLICATE_DETECTED',
  FAILED_RETRYABLE: 'FAILED_RETRYABLE',
  FAILED_PERMANENT: 'FAILED_PERMANENT',
  PRIVACY_VALIDATION_FAILED: 'PRIVACY_VALIDATION_FAILED',
  UNCONFIGURED: 'UNCONFIGURED',
  DISABLED: 'DISABLED',
  RETIRED: 'RETIRED',
  UNKNOWN: 'UNKNOWN',
});

const STATUS_TEXT = Object.freeze({
  CURRENT: 'Current — the posted message matches the latest design and data.',
  UPDATE_REQUIRED: 'Update required — the posted message is older than the current design or data.',
  UPDATE_IN_PROGRESS: 'Update in progress — another sync is running for this panel.',
  UPDATED: 'Updated — the message was edited in place.',
  CREATED: 'Created — a new message was posted.',
  ACCESS_DENIED: 'Access denied — EREBUS lacks a permission it needs in the channel.',
  DESTINATION_INVALID: 'Destination invalid — the saved channel or message cannot be used.',
  MESSAGE_DELETED: 'Message deleted — run a repair to post it again.',
  DUPLICATE_DETECTED: 'Duplicate detected — more than one copy of this panel is in the channel.',
  FAILED_RETRYABLE: 'Failed (temporary) — it will be retried on the next sync.',
  FAILED_PERMANENT: 'Failed — the panel could not be rendered or was rejected by Discord.',
  PRIVACY_VALIDATION_FAILED: 'Privacy check failed — the channel is visible to people who must not see it.',
  UNCONFIGURED: 'Not configured — no channel is bound.',
  DISABLED: 'Disabled.',
  RETIRED: 'Retired.',
  UNKNOWN: 'Unknown panel.',
});

const SUCCESS = new Set([STATUS.CURRENT, STATUS.UPDATED, STATUS.CREATED]);

/* ---------------------------------------------------------- hashing */

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    const json = typeof value.toJSON === 'function' ? value.toJSON() : value;
    if (json !== value) return stable(json);
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function hashOf(definition, body) {
  const files = (body.files || []).map((file) => file?.name || file?.attachment || 'file');
  const canonical = JSON.stringify({ components: stable(body.components || []), files });
  return crypto.createHash('sha256')
    .update(`${DESIGN_VERSION}|${RENDERER_VERSION}|${definition.version}|${canonical}`)
    .digest('hex').slice(0, 32);
}

/** Full visual/interaction fingerprint, shared with ticket panel reconciliation. */
function fingerprint(components) {
  return componentFingerprint(components);
}

/* ------------------------------------------------------------- storage */

function row(guildId, panelKey) {
  return db().prepare('SELECT * FROM panels WHERE guild_id = ? AND panel_key = ?').get(String(guildId), String(panelKey));
}

function list(guildId) {
  return db().prepare('SELECT * FROM panels WHERE guild_id = ? ORDER BY panel_key').all(String(guildId));
}

function bind(guildId, panelKey, channelId) {
  return db().transaction(() => {
    const now = Date.now();
    const previous = row(guildId, panelKey);
    if (previous?.message_id && String(previous.channel_id) !== String(channelId)) {
      db().prepare(`INSERT OR IGNORE INTO panel_relocations (guild_id, panel_key, old_channel_id, old_message_id, created_at)
        VALUES (?, ?, ?, ?, ?)`).run(guildId, panelKey, previous.channel_id, previous.message_id, now);
    }
    db().prepare(`
      INSERT INTO panels (guild_id, panel_key, channel_id, active, version, config, created_at, updated_at)
      VALUES (?, ?, ?, 1, 0, '{}', ?, ?)
      ON CONFLICT (guild_id, panel_key) DO UPDATE SET
        message_id = CASE WHEN panels.channel_id = excluded.channel_id THEN panels.message_id END,
        content_hash = CASE WHEN panels.channel_id = excluded.channel_id THEN panels.content_hash END,
        channel_id = excluded.channel_id, active = 1, updated_at = excluded.updated_at
    `).run(String(guildId), String(panelKey), String(channelId), now, now);
    settings.set(guildId, `channels.${panelKey}`, String(channelId));
    return row(guildId, panelKey);
  })();
}

function deactivate(guildId, panelKey) {
  db().prepare(`UPDATE panels SET active = 0, status = 'DISABLED', updated_at = ? WHERE guild_id = ? AND panel_key = ?`)
    .run(Date.now(), String(guildId), String(panelKey));
}

function persist(panelRow, { status, errorCode = null, errorMessage = null, privacyReasons = null, published = null }) {
  if (!panelRow?.id) return;
  const now = Date.now();
  const success = SUCCESS.has(status);
  db().prepare(`UPDATE panels SET status = ?, last_attempt_at = ?,
      last_success_at = CASE WHEN ? THEN ? ELSE last_success_at END,
      last_error_code = ?, last_error_message = ?, privacy = ?, updated_at = ? WHERE id = ?`)
    .run(status, now, success ? 1 : 0, now, success ? null : errorCode, success ? null : (errorMessage ? String(errorMessage).slice(0, 500) : null),
      privacyReasons ? JSON.stringify(privacyReasons) : null, now, panelRow.id);
  if (published) {
    db().prepare(`UPDATE panels SET message_id = COALESCE(?, message_id), version = ?, design_version = ?, renderer_version = ?, content_hash = ? WHERE id = ?`)
      .run(published.messageId || null, published.version, DESIGN_VERSION, RENDERER_VERSION, published.hash, panelRow.id);
  }
}

function recordDeployment(panelRow, { trigger, actorId, status, desiredHash, desiredVersion, verified = false, errorCode = null, errorMessage = null, messageId = null }) {
  try {
    db().prepare(`INSERT INTO panel_deployments (guild_id, panel_key, channel_id, message_id, trigger, actor_id,
        previous_version, desired_version, previous_design, desired_design, previous_hash, desired_hash, status, verified,
        error_code, error_message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(panelRow.guild_id, panelRow.panel_key, panelRow.channel_id || null, messageId || panelRow.message_id || null, trigger || 'manual', actorId || null,
        panelRow.version ?? null, desiredVersion ?? null, panelRow.design_version ?? null, DESIGN_VERSION, panelRow.content_hash ?? null,
        desiredHash ?? null, status, verified ? 1 : 0, errorCode, errorMessage ? String(errorMessage).slice(0, 500) : null, Date.now());
  } catch (error) {
    logger.warn('Could not record a panel deployment', error);
  }
}

function deployments(guildId, panelKey, limit = 5) {
  return db().prepare('SELECT * FROM panel_deployments WHERE guild_id = ? AND panel_key = ? ORDER BY id DESC LIMIT ?')
    .all(String(guildId), String(panelKey), limit);
}

/* --------------------------------------------------------- discord i/o */

function classify(error) {
  const code = discordCode(error);
  if (code === DISCORD_CODES.MISSING_PERMISSIONS || code === DISCORD_CODES.MISSING_ACCESS) return STATUS.ACCESS_DENIED;
  if (code === DISCORD_CODES.UNKNOWN_CHANNEL) return STATUS.DESTINATION_INVALID;
  if (code === DISCORD_CODES.UNKNOWN_MESSAGE) return STATUS.MESSAGE_DELETED;
  if (code === DISCORD_CODES.INVALID_FORM_BODY || error?.code === 'RENDER_LIMIT') return STATUS.FAILED_PERMANENT;
  if (isTransient(error)) return STATUS.FAILED_RETRYABLE;
  return STATUS.FAILED_RETRYABLE;
}

async function fetchMessage(channel, id) {
  try {
    return await channel.messages.fetch({ message: String(id), force: true });
  } catch (error) {
    if (discordCode(error) === DISCORD_CODES.UNKNOWN_MESSAGE) return null;
    throw error;
  }
}

/**
 * Does the live message show exactly the rendered panel?
 *
 * Compares the components field by field (generated ids and the optional
 * container accent excluded, see fingerprint.js). Discord does not promise
 * field order, so if the strict comparison fails the same messages are
 * compared ignoring only the order of the top-level components array; every
 * missing, extra or different text, button, select, media or flag still fails.
 */
function liveMatches(desired, live) {
  const own = Array.isArray(desired) ? desired : [];
  const received = Array.isArray(live) ? live : [];
  if (shape(own) === shape(received)) return true;
  if (own.length !== received.length) return false;
  const a = own.map(shape).sort().join('\u0000');
  const b = received.map(shape).sort().join('\u0000');
  return a === b;
}

/** The component list exactly as Discord receives it. */
function serialized(body) {
  const components = Array.isArray(body?.components) ? body.components : [];
  return components.map((component) => (typeof component?.toJSON === 'function' ? component.toJSON() : component));
}

async function cleanupRelocations(client, guild, panelKey) {
  const rows = db().prepare('SELECT id, old_channel_id, old_message_id FROM panel_relocations WHERE guild_id = ? AND panel_key = ? ORDER BY id')
    .all(String(guild.id), String(panelKey));
  for (const relocation of rows) {
    try {
      const oldChannel = await guild.channels.fetch(String(relocation.old_channel_id)).catch((error) => {
        if (discordCode(error) !== DISCORD_CODES.UNKNOWN_CHANNEL) throw error;
        return null;
      });
      const oldMessage = oldChannel?.messages?.fetch ? await fetchMessage(oldChannel, relocation.old_message_id) : null;
      if (oldMessage?.author?.id === client.user.id) await oldMessage.delete();
      db().prepare('DELETE FROM panel_relocations WHERE id = ?').run(relocation.id);
    } catch (error) {
      logger.warn(`Could not remove the old ${panelKey} panel message after a move`, error);
    }
  }
}

function render(definition, guildId) {
  const body = definition.build({ guildId, setting: settings.get });
  ui.assertValid(body, `${definition.key} panel`);
  return body;
}

/* ------------------------------------------------------------ reconcile */

async function reconcileLocked(client, guildId, panelKey, definition, options) {
  const { force = false, repair = true, trigger = 'manual', actorId = null } = options;
  let panelRow = row(guildId, panelKey);
  if (definition.retired && !panelRow) return { status: STATUS.RETIRED };
  if (!panelRow) {
    const configured = settings.get(guildId, `channels.${panelKey}`, null);
    if (!configured) return { status: STATUS.UNCONFIGURED };
    panelRow = bind(guildId, panelKey, String(configured));
  }
  if (!definition.retired && !panelRow.active && !force) return { status: STATUS.DISABLED };
  if (definition.retired && !panelRow.active) return { status: STATUS.RETIRED };

  const outcome = (status, extra = {}) => {
    persist(panelRow, { status, ...extra });
    if (status !== STATUS.CURRENT) {
      recordDeployment(panelRow, { trigger, actorId, status, desiredHash: extra.hash, desiredVersion: definition.version,
        verified: extra.verified, errorCode: extra.errorCode, errorMessage: extra.errorMessage, messageId: extra.published?.messageId });
    }
    return { status, ...extra };
  };

  const guild = client.guilds.cache.get(String(guildId));
  if (!guild) return outcome(STATUS.DESTINATION_INVALID, { errorCode: 'NO_GUILD', errorMessage: 'EREBUS is not in this server.' });

  let channel;
  try {
    channel = await guild.channels.fetch(String(panelRow.channel_id));
  } catch (error) {
    const status = classify(error);
    return outcome(status, { errorCode: String(discordCode(error) || error.code || 'FETCH_CHANNEL'), errorMessage: status === STATUS.DESTINATION_INVALID ? 'The saved channel was deleted.' : error.message });
  }
  if (!channel || ![0, 5].includes(channel.type) || String(channel.guildId) !== String(guildId)) {
    if (definition.retired) {
      db().prepare('UPDATE panels SET active = 0, updated_at = ? WHERE id = ?').run(Date.now(), panelRow.id);
      return { status: STATUS.RETIRED };
    }
    return outcome(STATUS.DESTINATION_INVALID, { errorCode: 'CHANNEL_TYPE', errorMessage: 'The saved channel is not a text or announcement channel in this server.' });
  }

  if (definition.privacy === 'staff' || definition.privacy === 'archive') {
    const check = privacy.validate(guild, channel, { purpose: definition.privacy, requireFiles: definition.privacy === 'archive' });
    if (!check.ok) {
      return outcome(STATUS.PRIVACY_VALIDATION_FAILED, {
        errorCode: check.reasons.map((r) => r.code).join(','),
        errorMessage: privacy.describe(check).join(' '),
        privacyReasons: check.reasons,
      });
    }
  }

  let body;
  try {
    body = render(definition, guildId);
  } catch (error) {
    logger.error(`Panel ${panelKey} could not be rendered`, error);
    return outcome(STATUS.FAILED_PERMANENT, { errorCode: error.code || 'RENDER_FAILED', errorMessage: error.message });
  }
  // What Discord receives: builders serialized with every API field (a builder's
  // raw JSON omits e.g. separator spacing:1). Read-back is compared against it.
  const desired = serialized(body);
  const hash = hashOf(definition, body);

  const me = guild.members.me;
  const needed = ['ViewChannel', 'SendMessages', 'ReadMessageHistory', ...(body.files?.length ? ['AttachFiles'] : [])];
  const missing = needed.filter((name) => !me || !channel.permissionsFor(me)?.has(name));
  if (missing.length) return outcome(STATUS.ACCESS_DENIED, { hash, errorCode: 'MISSING_PERMISSIONS', errorMessage: `EREBUS needs ${missing.join(', ')} in #${channel.name}.` });

  let message = null;
  try {
    message = panelRow.message_id ? await fetchMessage(channel, panelRow.message_id) : null;
  } catch (error) {
    const status = classify(error);
    return outcome(status, { hash, errorCode: String(discordCode(error) || 'FETCH_MESSAGE'), errorMessage: error.message });
  }
  if (message && message.author?.id !== client.user.id) {
    return outcome(STATUS.DESTINATION_INVALID, { hash, errorCode: 'FOREIGN_MESSAGE', errorMessage: 'The message saved for this panel was not posted by EREBUS. Bind the panel again.' });
  }

  const edit = { ...body, content: null, embeds: [], attachments: [] };
  try {
    if (definition.retired) {
      if (message && (panelRow.content_hash !== hash || force)) await message.edit(edit);
      db().prepare('UPDATE panels SET active = 0, version = ?, content_hash = ?, status = ?, updated_at = ? WHERE id = ?')
        .run(definition.version, hash, STATUS.RETIRED, Date.now(), panelRow.id);
      return { status: STATUS.RETIRED };
    }

    if (message) {
      const isV2 = Boolean(Number(message.flags?.bitfield ?? message.flags ?? 0) & ui.FLAGS.IS_COMPONENTS_V2);
      const stale = force || !isV2 || panelRow.content_hash !== hash || panelRow.design_version !== DESIGN_VERSION
        || Number(panelRow.renderer_version) !== RENDERER_VERSION || Number(panelRow.version) !== Number(definition.version);
      if (!stale) {
        persist(panelRow, { status: STATUS.CURRENT });
        await cleanupRelocations(client, guild, panelKey);
        return { status: STATUS.CURRENT, hash };
      }
      persist(panelRow, { status: STATUS.UPDATE_IN_PROGRESS });
      const edited = await message.edit(edit);
      const readBack = await fetchMessage(channel, edited.id);
      const verified = Boolean(readBack)
        && readBack.author?.id === client.user.id
        && liveMatches(desired, readBack.components || []);
      if (!verified) {
        logger.warn(`Panel ${panelKey} was edited but Discord read-back did not match the desired payload`);
        return outcome(STATUS.FAILED_RETRYABLE, { hash, verified: false, errorCode: 'READBACK_MISMATCH',
          errorMessage: 'Discord accepted the edit, but the live message did not match the requested panel. Sync again to retry.' });
      }
      await cleanupRelocations(client, guild, panelKey);
      return outcome(STATUS.UPDATED, { hash, verified: true, published: { messageId: edited.id, version: definition.version, hash } });
    }

    if (panelRow.message_id && !repair) {
      return outcome(STATUS.MESSAGE_DELETED, { hash, errorCode: 'UNKNOWN_MESSAGE', errorMessage: 'The panel message was deleted. Run /panels repair to post it again.' });
    }
    if (!repair) return outcome(STATUS.MESSAGE_DELETED, { hash, errorCode: 'NOT_POSTED', errorMessage: 'The panel has not been posted yet. Run /panels repair.' });

    const nonce = crypto.createHash('sha256').update(`erebus-panel:${guildId}:${panelKey}:${panelRow.channel_id}:${panelRow.message_id || 'new'}`).digest('hex').slice(0, 24);
    const posted = await channel.send({ ...body, nonce, enforceNonce: true });
    const saved = db().prepare(`UPDATE panels SET message_id = ? WHERE id = ? AND channel_id = ? AND active = 1 AND message_id IS ?`)
      .run(posted.id, panelRow.id, panelRow.channel_id, panelRow.message_id).changes;
    if (!saved) {
      await posted.delete().catch(() => {});
      return outcome(STATUS.FAILED_RETRYABLE, { hash, errorCode: 'BINDING_CHANGED', errorMessage: 'The panel was moved while it was being posted. The new copy was removed; sync again.' });
    }
    const readBack = await fetchMessage(channel, posted.id);
    const verified = Boolean(readBack) && readBack.author?.id === client.user.id
      && liveMatches(desired, readBack.components || []);
    if (!verified) {
      logger.warn(`Panel ${panelKey} was posted but Discord read-back did not match the desired payload`);
      return outcome(STATUS.FAILED_RETRYABLE, { hash, verified: false, errorCode: 'READBACK_MISMATCH',
        errorMessage: 'The new panel was posted but could not be verified against the rendered design. Sync again to retry.' });
    }
    await cleanupRelocations(client, guild, panelKey);
    return outcome(STATUS.CREATED, { hash, verified: true, published: { messageId: posted.id, version: definition.version, hash } });
  } catch (error) {
    const status = classify(error);
    logger.warn(`Panel ${panelKey} sync failed (${status})`, error);
    return outcome(status, { hash, errorCode: String(discordCode(error) || error.code || 'UNKNOWN'), errorMessage: error.message });
  }
}

/** Reconcile one panel; resolves to a STATUS string. */
async function syncOne(client, guildId, panelKey, options = {}) {
  const definition = Object.hasOwn(definitions, panelKey) ? definitions[panelKey] : null;
  if (typeof definition?.build !== 'function') return STATUS.UNKNOWN;
  const key = `panel-sync:${guildId}:${panelKey}`;
  if (!locks.claim(key, 5 * 60_000)) return STATUS.UPDATE_IN_PROGRESS;
  try {
    const result = await reconcileLocked(client, String(guildId), panelKey, definition, options);
    return result.status;
  } finally {
    locks.release(key);
  }
}

async function syncGuild(client, guildId, { keys, ...options } = {}) {
  const targets = keys?.length ? keys : Object.keys(definitions);
  const result = {};
  for (const key of targets) {
    result[key] = await syncOne(client, guildId, key, options).catch((error) => {
      logger.error(`Panel ${key} sync crashed`, error);
      return STATUS.FAILED_RETRYABLE;
    });
  }
  return result;
}

/** Read-only status: compares desired state with the actual bound Discord message. */
async function audit(client, guildId) {
  const guild = client?.guilds?.cache?.get(String(guildId)) || null;
  const out = [];
  for (const [key, definition] of Object.entries(definitions)) {
    if (definition.retired) continue;
    const panelRow = row(guildId, key);
    const entry = { key, channelId: panelRow?.channel_id || null, messageId: panelRow?.message_id || null, stored: panelRow?.status || null };
    if (!panelRow) { out.push({ ...entry, status: settings.get(guildId, `channels.${key}`, null) ? STATUS.UPDATE_REQUIRED : STATUS.UNCONFIGURED }); continue; }
    if (!panelRow.active) { out.push({ ...entry, status: STATUS.DISABLED }); continue; }
    let desired;
    let hash;
    try { desired = render(definition, guildId); hash = hashOf(definition, desired); }
    catch (error) { out.push({ ...entry, status: STATUS.FAILED_PERMANENT, error: error.message }); continue; }
    let status = panelRow.content_hash === hash && panelRow.design_version === DESIGN_VERSION
      && Number(panelRow.renderer_version) === RENDERER_VERSION && Number(panelRow.version) === Number(definition.version)
      ? STATUS.CURRENT : STATUS.UPDATE_REQUIRED;

    if (guild) {
      let channel;
      try { channel = await guild.channels.fetch(String(panelRow.channel_id)); }
      catch (error) {
        status = classify(error);
        entry.error = error.message;
        out.push({ ...entry, status });
        continue;
      }
      if (!channel || String(channel.guildId) !== String(guildId) || ![0, 5].includes(channel.type)) {
        out.push({ ...entry, status: STATUS.DESTINATION_INVALID, error: 'The saved panel channel is missing or is not a text channel in this server.' });
        continue;
      }
      if (!panelRow.message_id) {
        out.push({ ...entry, status: STATUS.MESSAGE_DELETED, error: 'No message is bound to this panel.' });
        continue;
      }
      let live;
      try { live = await fetchMessage(channel, panelRow.message_id); }
      catch (error) {
        out.push({ ...entry, status: classify(error), error: error.message });
        continue;
      }
      if (!live) {
        out.push({ ...entry, status: STATUS.MESSAGE_DELETED, error: 'The bound panel message no longer exists.' });
        continue;
      }
      if (live.author?.id !== client.user.id) {
        out.push({ ...entry, status: STATUS.DESTINATION_INVALID, error: 'The bound message was not posted by EREBUS.' });
        continue;
      }
      const isV2 = Boolean(Number(live.flags?.bitfield ?? live.flags ?? 0) & ui.FLAGS.IS_COMPONENTS_V2);
      if (!isV2 || !liveMatches(serialized(desired), live.components || [])) status = STATUS.UPDATE_REQUIRED;

      const recent = await channel.messages.fetch({ limit: 30 }).catch(() => null);
      if (recent) {
        const eyebrow = `-# EREBUS · ${definition.section}`;
        const copies = [...recent.values()].filter((m) => m.author?.id === client.user.id && m.id !== panelRow.message_id
          && JSON.stringify((m.components || []).map(ui.json)).includes(JSON.stringify(eyebrow).slice(1, -1)));
        if (copies.length) { status = STATUS.DUPLICATE_DETECTED; entry.duplicates = copies.map((m) => m.id); }
      }
    }
    out.push({ ...entry, status, error: entry.error || panelRow.last_error_message || null,
      lastSuccessAt: panelRow.last_success_at || null, liveVerified: Boolean(guild) });
  }
  return out;
}

function explain(status) {
  return STATUS_TEXT[status] || String(status);
}

function preview(panelKey, guildId) {
  const definition = Object.hasOwn(definitions, panelKey) ? definitions[panelKey] : null;
  if (typeof definition?.build !== 'function' || definition.retired) return null;
  return { ...render(definition, guildId), definition };
}

function keys() {
  return Object.keys(definitions).filter((key) => !definitions[key].retired);
}

module.exports = {
  STATUS,
  STATUS_TEXT,
  explain,
  hashOf,
  fingerprint,
  row,
  list,
  bind,
  deactivate,
  syncOne,
  syncGuild,
  audit,
  deployments,
  preview,
  keys,
  classify,
};
