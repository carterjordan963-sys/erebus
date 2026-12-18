'use strict';

/**
 * Control Center (`/control`): private, session-scoped administration.
 *
 * Opening the control center creates a session bound to this server and
 * this user (30 minutes). Every control carries only that session's opaque
 * id; each click checks the session (same user, same server, not expired),
 * the route's policy (Administrator tier) and any stricter tier the specific
 * change needs. Custom IDs and component values are never treated as proof
 * of authorization.
 *
 * Pages live in controlSections.js; this file owns navigation and actions.
 * High-impact actions (lockdown, recovery) go through the security module's
 * preview-and-confirm flow. Sensitive changes are written to the audit log.
 */
const path = require('node:path');
const { AttachmentBuilder, PermissionFlagsBits } = require('discord.js');
const config = require('../config');
const { defineModule } = require('../core/manifest');
const { cid } = require('../core/interactions');
const sessions = require('../core/sessions');
const settings = require('../core/settings');
const locks = require('../core/locks');
const { UserError } = require('../core/errors');
const ui = require('../services/components');
const text = require('../ui/text');
const { COLORS } = require('../ui/tokens');
const authz = require('../security/authz');
const audit = require('../services/audit');
const embeds = require('../services/embeds');
const views = require('./controlSections');

const mod = defineModule('control', { description: 'Owner control center' });

const SESSION_TTL = 30 * 60_000;
const SESSION_ACTION = 'control';
const BACKUP_SPACING_MS = 10 * 60_000;

/* -------------------------------------------------------------- sessions */

function guardSession(interaction, sid) {
  const check = sessions.inspect(sid, { userId: interaction.user.id, guildId: interaction.guildId, action: SESSION_ACTION });
  if (check.ok) return check.session;
  const why = {
    expired: 'This control center has expired.',
    user: 'This control center belongs to someone else.',
    guild: 'This control center belongs to another server.',
  }[check.reason] || 'This control center is no longer valid.';
  throw new UserError(`${why} Run /control to open a new one.`, { code: `SESSION_${String(check.reason || 'missing').toUpperCase()}` });
}

/** Register a control route: session check first, then the handler. */
function control(kind, action, handler, { tier = 'admin' } = {}) {
  mod[kind]('ctrl', action, async (context) => {
    const [sid, ...args] = context.args || [];
    const session = guardSession(context.interaction, sid);
    return handler({ ...context, sid, args, session });
  }, { policy: tier });
}

/** Can this actor change the role mapping of `tier`? Only tiers below their own; principals change all. */
function canEditTier(actor, tier) {
  if (!actor) return false;
  if (actor.botOwner || actor.serverOwner) return true;
  return authz.outranks(actor.tier, tier);
}

/* --------------------------------------------------------------- render */

function navigation(sid) {
  return ui.card({
    eyebrow: 'Control center',
    title: 'Pages',
    description: 'Open a server system or an administration page.',
    controls: [
      ui.actionRow(ui.select(cid('ctrl', 'open', sid, 'systems'), 'Server systems', views.GROUPS.systems.map(([value, label]) => ({ label, value })))),
      ui.actionRow(ui.select(cid('ctrl', 'open', sid, 'admin'), 'Administration', views.GROUPS.admin.map(([value, label]) => ({ label, value })))),
    ],
  });
}

/**
 * Components for one page. `note` is an optional result line shown at the
 * top: a string, or { body, tone } where tone 'warning' marks "not changed".
 */
async function render(interaction, sid, key, note = null) {
  const actor = authz.resolve(interaction.member, interaction.guild);
  const view = await views.build({ guild: interaction.guild, client: interaction.client, sid, actor }, key);
  const session = sessions.get(sid);
  const result = typeof note === 'string' ? { body: note } : note;
  const sections = result?.body ? [{ title: result.tone === 'warning' ? 'Not changed' : 'Done', body: result.body }, ...view.sections] : view.sections;
  const nav = view.key === 'overview'
    ? ui.actionRow(ui.button(cid('ctrl', 'go', sid, 'overview'), 'Refresh', 2))
    : ui.actionRow(ui.button(cid('ctrl', 'go', sid, 'overview'), 'Back to overview', 2), ui.button(cid('ctrl', 'go', sid, view.key), 'Refresh', 2));
  const page = ui.card({
    eyebrow: `Control center · ${view.group}`,
    title: view.title,
    description: view.description,
    sections,
    controls: [...(view.controls || []).slice(0, 4), nav],
    tone: result?.tone === 'warning' ? 'warning' : 'brand',
    footer: `Only you can see this · controls expire ${session ? text.relative(session.expires_at) : 'soon'}`,
  });
  return view.key === 'overview' ? [page, navigation(sid)] : [page];
}

async function show(interaction, sid, key, note = null) {
  if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate();
  await interaction.editReply(ui.update(await render(interaction, sid, key, note)));
}

/** Entry point for `/control`: opens a new session and returns the overview. */
async function open(interaction) {
  authz.requireTier(interaction.member, interaction.guild, 'admin', 'The control center is for EREBUS administrators.');
  const sid = sessions.create({ guildId: interaction.guildId, userId: interaction.user.id, action: SESSION_ACTION, ttlMs: SESSION_TTL });
  return ui.message(await render(interaction, sid, 'overview'), { ephemeral: true });
}

function chooser({ sid, section, title, description, select, back }) {
  return ui.update([ui.card({
    eyebrow: `Control center · ${section}`,
    title,
    description,
    controls: [ui.actionRow(select), ui.actionRow(ui.button(cid('ctrl', 'go', sid, back), 'Cancel', 2))],
    footer: 'Nothing changes until you pick something',
  })]);
}

function securityLog(client, guildId, title, description) {
  return audit.mirror(client, guildId, 'security', embeds.log({ title, description })).catch(() => {});
}

/* ---------------------------------------------------------- navigation */

control('button', 'go', async ({ interaction, sid, args }) => show(interaction, sid, args[0]));
control('select', 'open', async ({ interaction, sid }) => show(interaction, sid, interaction.values[0]));

/* ------------------------------------------------------- module switches */

control('button', 'toggle', async ({ interaction, sid, args }) => {
  const entry = views.MODULES.find(([key]) => key === args[0]);
  if (!entry) throw new UserError('That system has no switch.');
  const [key, label] = entry;
  const next = !views.moduleOn(interaction.guildId, key);
  if (key === 'security' && !next) {
    authz.requireTier(interaction.member, interaction.guild, 'owner', 'Pausing security detection needs the Owner tier.');
  }
  settings.set(interaction.guildId, `modules.${key}`, next);
  audit.record({ guildId: interaction.guildId, kind: 'control.module-switch', actorId: interaction.user.id, detail: { module: key, enabled: next } });
  if (key === 'security' || key === 'automod') {
    securityLog(interaction.client, interaction.guildId, `${label} ${next ? 'resumed' : 'paused'}`, `<@${interaction.user.id}> ${next ? 'resumed' : 'paused'} ${label.toLowerCase()} from the control center.`);
  }
  await show(interaction, sid, 'modules', `${label} is now ${next ? 'on' : 'paused'}.`);
});

/* -------------------------------------------------------- destinations */

function channelField(feature) {
  const field = views.CHANNEL_FIELDS.find(([key]) => key === feature);
  if (!field) throw new UserError('That destination does not exist.');
  return { key: field[0], label: field[1], owner: Boolean(field[2]?.owner) };
}

control('select', 'chooseChannel', async ({ interaction, sid }) => {
  const field = channelField(interaction.values[0]);
  if (field.owner) authz.requireTier(interaction.member, interaction.guild, 'owner', `Only owners can change the ${field.label.toLowerCase()}.`);
  const current = settings.get(interaction.guildId, `channels.${field.key}`, null);
  const archive = field.key === 'ticketTranscripts';
  await interaction.update(chooser({
    sid,
    section: 'Channels',
    back: 'channels',
    title: `Choose the ${field.label.toLowerCase()} channel`,
    description: `Pick an existing text channel. EREBUS does not create or move channels from here.${archive ? ' The archive must be private: only owners, archive roles and EREBUS may read it, or tickets will not close.' : ''}`,
    select: ui.channelSelect(cid('ctrl', 'setChannel', sid, field.key), 'Select a channel', { channelTypes: archive ? [0] : [0, 5], defaults: current ? [current] : [] }),
  }));
});

control('select', 'setChannel', async ({ interaction, sid, args, client }) => {
  const field = channelField(args[0]);
  if (field.owner) authz.requireTier(interaction.member, interaction.guild, 'owner', `Only owners can change the ${field.label.toLowerCase()}.`);
  const channel = interaction.channels?.first?.();
  if (!channel || channel.guildId !== interaction.guildId || !channel.isTextBased?.()) throw new UserError('Choose a text channel from this server.');
  const guild = interaction.guild;
  const panels = require('../services/panels');
  const definition = panels.definitions[field.key];
  let note;
  if (definition && !definition.retired) {
    if (definition.privacy && definition.privacy !== 'public') {
      const privacy = require('../panels/privacy');
      const check = privacy.validate(guild, channel, { purpose: definition.privacy });
      if (!check.ok) {
        return show(interaction, sid, 'channels', { tone: 'warning', body: `<#${channel.id}> cannot hold the ${field.label.toLowerCase()}:\n${text.bullets(privacy.describe(check))}\nFix the channel’s permissions, then choose it again.` });
      }
    }
    await interaction.deferUpdate();
    panels.bind(guild.id, field.key, channel.id);
    const status = await panels.syncOne(client, guild.id, field.key, { force: true, repair: true, trigger: 'control', actorId: interaction.user.id });
    note = `${field.label} → <#${channel.id}>. Panel: ${panels.explain(status)}.`;
  } else {
    settings.set(guild.id, `channels.${field.key}`, channel.id);
    note = `${field.label} → <#${channel.id}>.`;
  }
  audit.record({ guildId: guild.id, kind: 'control.channel-set', actorId: interaction.user.id, channelId: channel.id, detail: { feature: field.key } });
  return show(interaction, sid, 'channels', note);
});

control('select', 'chooseLog', async ({ interaction, sid }) => {
  const kind = interaction.values[0];
  const field = views.LOG_FIELDS.find(([key]) => key === kind);
  if (!field) throw new UserError('That log route does not exist.');
  const current = settings.get(interaction.guildId, `logging.${kind}`, null);
  await interaction.update(chooser({
    sid,
    section: 'Logging',
    back: 'logging',
    title: `Choose where ${field[1].toLowerCase()} are logged`,
    description: 'Pick an existing private text channel. Members must not be able to read it, and EREBUS needs to view it, send messages and embed links there.',
    select: ui.channelSelect(cid('ctrl', 'setLog', sid, kind), 'Select a log channel', { channelTypes: [0], defaults: current ? [current] : [] }),
  }));
});

const LOG_BLOCKERS = new Set(['EVERYONE_CAN_VIEW', 'MEMBER_ROLE_CAN_VIEW', 'BOT_CANNOT_VIEW', 'BOT_CANNOT_SEND', 'BOT_CANNOT_EMBED']);

control('select', 'setLog', async ({ interaction, sid, args }) => {
  const kind = args[0];
  const field = views.LOG_FIELDS.find(([key]) => key === kind);
  if (!field) throw new UserError('That log route does not exist.');
  const channel = interaction.channels?.first?.();
  if (!channel || channel.guildId !== interaction.guildId || !channel.isTextBased?.()) throw new UserError('Choose a text channel from this server.');
  const privacy = require('../panels/privacy');
  const check = privacy.validate(interaction.guild, channel, { purpose: 'staff', requireFiles: false });
  const blockers = check.reasons.filter((reason) => LOG_BLOCKERS.has(reason.code));
  if (blockers.length) {
    return show(interaction, sid, 'logging', { tone: 'warning', body: `<#${channel.id}> cannot be a log channel:\n${text.bullets(privacy.describe({ ok: false, reasons: blockers }))}` });
  }
  settings.set(interaction.guildId, `logging.${kind}`, channel.id);
  audit.record({ guildId: interaction.guildId, kind: 'control.log-route-set', actorId: interaction.user.id, channelId: channel.id, detail: { route: kind } });
  const extra = check.reasons.filter((reason) => !LOG_BLOCKERS.has(reason.code));
  return show(interaction, sid, 'logging', `${field[1]} → <#${channel.id}>.${extra.length ? `\nNote: ${privacy.describe({ ok: false, reasons: extra }).join(' ')}` : ''}`);
});

/* ---------------------------------------------------------------- roles */

control('select', 'setMember', async ({ interaction, sid }) => {
  const guild = interaction.guild;
  const role = interaction.roles?.first?.();
  if (!role || role.id === guild.id) throw new UserError('Choose one ordinary role.');
  const problems = [];
  if (role.managed) problems.push('it is managed by an integration');
  const dangerous = require('./security').dangerousPermissionsOf(role);
  if (dangerous.length) problems.push('it has moderation or administration permissions');
  const me = guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) problems.push('EREBUS lacks Manage Roles');
  else if (me.roles.highest.position <= role.position) problems.push('it is not below EREBUS’s highest role');
  const tier = Object.entries(authz.ROLE_KEYS).find(([, key]) => settings.list(guild.id, key).includes(role.id));
  if (tier) problems.push(`it is mapped to the ${authz.LABELS[tier[0]]} tier`);
  if (problems.length) {
    return show(interaction, sid, 'roles', { tone: 'warning', body: `<@&${role.id}> cannot be the automatic Member role because ${problems.join(', ')}.` });
  }
  const previous = settings.get(guild.id, 'roles.member', null);
  settings.set(guild.id, 'roles.member', role.id);
  audit.record({ guildId: guild.id, kind: 'control.member-role-set', actorId: interaction.user.id, targetId: role.id, detail: { previous } });
  return show(interaction, sid, 'roles', `New members will receive <@&${role.id}>. Existing members are not changed.`);
});

/* ---------------------------------------------------------- access tiers */

control('select', 'tierPick', async ({ interaction, sid }) => {
  const tier = authz.tierKey(interaction.values[0]);
  const actor = authz.resolve(interaction.member, interaction.guild);
  if (!canEditTier(actor, tier)) {
    throw new UserError(tier === 'owner'
      ? 'Only the server owner (or a bot owner) can change the Owner tier.'
      : `You can change tiers below your own. You are ${actor.label === 'Administrator' || actor.label === 'Owner' ? 'an' : 'a'} ${actor.label} here.`);
  }
  const current = settings.list(interaction.guildId, authz.ROLE_KEYS[tier]);
  await interaction.update(chooser({
    sid,
    section: 'Access tiers',
    back: 'access',
    title: `${authz.LABELS[tier]} roles`,
    description: `Select every role that should have the ${authz.LABELS[tier]} tier (up to 10), or clear the selection to remove them all. A role belongs to one tier: choosing it here moves it from any other tier you can change.`,
    select: ui.roleSelect(cid('ctrl', 'tierSet', sid, tier), `Roles with the ${authz.LABELS[tier]} tier`, { minValues: 0, maxValues: 10, defaults: current }),
  }));
});

control('select', 'tierSet', async ({ interaction, sid, args }) => {
  const guild = interaction.guild;
  const tier = authz.tierKey(args[0]);
  if (!authz.ROLE_KEYS[tier]) throw new UserError('That tier has no role mapping.');
  const actor = authz.resolve(interaction.member, guild);
  if (!canEditTier(actor, tier)) throw new UserError('You can no longer change this tier.');
  const selected = [...(interaction.roles?.values?.() || [])];
  const memberRole = String(settings.get(guild.id, 'roles.member', '') || '');
  const refusals = [];
  for (const role of selected) {
    if (role.id === guild.id) refusals.push('@everyone cannot hold a tier');
    else if (role.managed) refusals.push(`<@&${role.id}> is managed by an integration`);
    else if (role.id === memberRole) refusals.push(`<@&${role.id}> is the automatic Member role`);
    else {
      const other = Object.entries(authz.ROLE_KEYS).find(([name, key]) => name !== tier && settings.list(guild.id, key).includes(role.id));
      if (other && !canEditTier(actor, other[0])) refusals.push(`<@&${role.id}> has the ${authz.LABELS[other[0]]} tier, which you cannot change`);
    }
  }
  if (refusals.length) return show(interaction, sid, 'access', { tone: 'warning', body: text.bullets(refusals) });

  const key = authz.ROLE_KEYS[tier];
  const before = settings.list(guild.id, key);
  const after = selected.map((role) => role.id);
  const moved = {};
  for (const [name, otherKey] of Object.entries(authz.ROLE_KEYS)) {
    if (name === tier) continue;
    const list = settings.list(guild.id, otherKey);
    const next = list.filter((id) => !after.includes(id));
    if (next.length !== list.length) {
      settings.set(guild.id, otherKey, next);
      moved[name] = list.filter((id) => after.includes(id));
    }
  }
  settings.set(guild.id, key, after);
  const added = after.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !after.includes(id));
  audit.record({ guildId: guild.id, kind: 'authz.tier-roles-changed', actorId: interaction.user.id, detail: { tier, added, removed, moved } });
  if (added.length || removed.length) {
    securityLog(interaction.client, guild.id, 'Access tier changed', `<@${interaction.user.id}> changed the ${authz.LABELS[tier]} tier.${added.length ? `\nAdded: ${added.map((id) => `<@&${id}>`).join(', ')}` : ''}${removed.length ? `\nRemoved: ${removed.map((id) => `<@&${id}>`).join(', ')}` : ''}`);
  }
  return show(interaction, sid, 'access', added.length || removed.length
    ? `${authz.LABELS[tier]} tier updated.${added.length ? ` Added ${added.map((id) => `<@&${id}>`).join(', ')}.` : ''}${removed.length ? ` Removed ${removed.map((id) => `<@&${id}>`).join(', ')}.` : ''}`
    : 'Nothing changed.');
});

/* ------------------------------------------------------------- security */

control('button', 'panic', async ({ interaction }) => interaction.reply(require('./security').previewPanic(interaction)));
control('button', 'recover', async ({ interaction }) => interaction.reply(require('./security').previewRecover(interaction)));

/* --------------------------------------------------------------- panels */

control('button', 'sync', async ({ interaction, sid, client }) => {
  await interaction.deferUpdate();
  const panels = require('../services/panels');
  const result = await locks.withLock(`panels-sync:${interaction.guildId}`,
    () => panels.syncGuild(client, interaction.guildId, { repair: true, trigger: 'control', actorId: interaction.user.id }),
    { busyMessage: 'Panels are already being updated in this server.' });
  const lines = Object.entries(result)
    .filter(([, status]) => ![panels.STATUS.UNCONFIGURED, panels.STATUS.RETIRED].includes(status))
    .map(([key, status]) => `**${key}** · ${panels.explain(status)}`);
  audit.record({ guildId: interaction.guildId, kind: 'panels.sync', actorId: interaction.user.id, detail: result });
  return show(interaction, sid, 'panels', lines.length ? lines.join('\n') : 'No panels are bound yet.');
});

/* ------------------------------------------------------------- commands */

control('button', 'resync', async ({ interaction, sid, client }) => {
  await interaction.deferUpdate();
  const results = await require('../core/registry').sync(client, { guildIds: [interaction.guildId] });
  const result = results[0];
  audit.record({ guildId: interaction.guildId, kind: 'commands.sync', actorId: interaction.user.id, detail: { ok: result?.ok, registered: result?.registered, expected: result?.expected } });
  const note = result?.ok
    ? `Commands verified: ${result.registered} of ${result.expected} registered.`
    : { tone: 'warning', body: `The sync did not complete: ${result?.error || `missing ${result?.missing?.join(', ') || 'unknown'}`}.` };
  return show(interaction, sid, 'commands', note);
});

/* -------------------------------------------------------------- backups */

control('button', 'dbBackup', async ({ interaction, sid }) => {
  const latest = views.listBackups()?.[0];
  if (latest && Date.now() - latest.mtimeMs < BACKUP_SPACING_MS) {
    throw new UserError(`A backup was made ${text.relative(latest.mtimeMs)}. Manual backups are limited to one every 10 minutes.`);
  }
  await interaction.deferUpdate();
  const connection = require('../db/connection');
  const result = await locks.withLock('database-backup',
    async () => connection.backupTo(path.join(config.backupDir, connection.backupName('manual'))),
    { busyMessage: 'A backup is already running.', ttlMs: 10 * 60_000 });
  const file = path.basename(result.path);
  audit.record({ guildId: interaction.guildId, kind: 'database.backup', actorId: interaction.user.id, detail: { file, bytes: result.bytes, tables: result.tables, rows: result.rows } });
  return show(interaction, sid, 'backups', `Backup saved and verified: ${file} · ${text.plural(result.tables, 'table')} · ${text.plural(result.rows, 'row')}.`);
}, { tier: 'owner' });

/* ------------------------------------------------------------- settings */

control('button', 'exportSettings', async ({ interaction }) => {
  const all = settings.all(interaction.guildId);
  const kept = Object.fromEntries(Object.entries(all).filter(([key]) => !views.SECRET_KEY.test(key)));
  const omitted = Object.keys(all).length - Object.keys(kept).length;
  const name = `erebus-settings-${interaction.guildId}.json`;
  const body = JSON.stringify({ exportedAt: new Date().toISOString(), version: config.version, settings: kept }, null, 2);
  audit.record({ guildId: interaction.guildId, kind: 'control.settings-export', actorId: interaction.user.id, detail: { count: Object.keys(kept).length, omitted } });
  return interaction.reply(ui.message([ui.container([
    ui.textDisplay(`### Settings export\n${text.plural(Object.keys(kept).length, 'setting')}${omitted ? `; ${text.plural(omitted, 'value')} that look like secrets were left out` : ''}.`),
    ui.attachedFile(name),
  ], COLORS.bone)], { ephemeral: true, files: [new AttachmentBuilder(Buffer.from(body, 'utf8'), { name })] }));
});

module.exports = {
  open,
  render,
  canEditTier,
  guardSession,
  SESSION_TTL,
  SECTIONS: views.SECTIONS,
  GROUPS: views.GROUPS,
  MODULES: views.MODULES,
  manifest: mod.manifest,
};
