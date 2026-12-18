'use strict';

/**
 * A small in-memory stand-in for the parts of discord.js that EREBUS
 * touches. It keeps real state — messages persist, edits change them,
 * deletes remove them, role changes stick to the member — so a test can
 * check what a server would actually show. It can be told to fail the next
 * send, edit, fetch or role change with a given Discord error, and it
 * enforces the Discord rules the features depend on:
 *
 * - a Components V2 message cannot carry content or embeds, and an edit
 *   cannot remove the V2 flag;
 * - EREBUS can only add or remove roles below its highest role, and only
 *   with Manage Roles;
 * - closed DMs refuse messages.
 *
 * All IDs are synthetic (10^17 + n).
 */
const { PermissionFlagsBits, OverwriteType, Collection } = require('discord.js');
const ui = require('../../src/ui/components');

const ALL_PERMISSIONS = Object.keys(PermissionFlagsBits);
const V2 = ui.FLAGS.IS_COMPONENTS_V2;

let counter = 50_000n;
const nextId = () => String(10n ** 17n + (counter += 1n));

function discordError(code, message = `Discord error ${code}`, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

/**
 * A permission set shaped like discord.js's PermissionsBitField (has, any,
 * bitfield, toArray). Unlike discord.js, Administrator does not imply the
 * other permissions here, so tests see exactly what a role was given.
 */
function permissionSet(names) {
  const set = new Set(names);
  const bitfield = [...set].reduce((mask, name) => mask | (PermissionFlagsBits[name] ?? 0n), 0n);
  const holds = (flag) => (typeof flag === 'bigint' ? flag !== 0n && (bitfield & flag) === flag : set.has(String(flag)));
  return {
    bitfield,
    has: (flag) => (Array.isArray(flag) ? flag.every(holds) : holds(flag)),
    any: (flags) => (Array.isArray(flags) ? flags : [flags])
      .some((flag) => (typeof flag === 'bigint' ? (bitfield & flag) !== 0n : set.has(String(flag)))),
    toArray: () => [...set],
  };
}

const snapshot = (list) => (list || []).map(ui.json).map((component) => JSON.parse(JSON.stringify(component)));
const embedJson = (list) => (list || []).map((embed) => JSON.parse(JSON.stringify(typeof embed?.toJSON === 'function' ? embed.toJSON() : embed)));
const attachmentsOf = (files) => (files || []).map((file) => {
  const id = nextId();
  return [id, { id, name: String(file?.name ?? file?.attachment?.name ?? 'file') }];
});

function assertShape(message) {
  if ((message.flags.bitfield & V2) && (message.content || message.embeds.length)) {
    throw discordError(50035, 'Invalid Form Body: a Components V2 message cannot have content or embeds', 400);
  }
}

function fakeServer({ guildId = nextId(), botId = nextId(), ownerId = nextId(), botPosition = 100 } = {}) {
  // discord.js Collections (Map subclasses with filter/find/some), as in a real client.
  const channels = new Collection();
  const roles = new Collection();
  const members = new Collection();
  const users = new Collection();
  const auditEntries = [];
  const log = { sent: 0, edits: 0, deleted: 0 };
  const roleChanges = [];
  const dms = [];
  const failNext = { roles: null };

  const client = {
    user: { id: botId, tag: 'EREBUS#0000', username: 'EREBUS', bot: true, displayAvatarURL: () => null },
    guilds: { cache: new Collection() },
    channels: { cache: channels, fetch: async (channelId) => channels.get(String(channelId)) || null },
    users: {
      cache: users,
      async fetch(id) {
        const user = users.get(String(id));
        if (!user) throw discordError(10013, 'Unknown User', 404);
        return user;
      },
    },
    ws: { ping: 42 },
    uptime: 3_600_000,
    application: { id: botId },
  };
  const me = {
    id: botId,
    user: client.user,
    roles: { cache: new Collection(), highest: { position: botPosition } },
    permissions: permissionSet(ALL_PERMISSIONS),
  };
  const guild = {
    id: guildId,
    ownerId,
    name: 'Test server',
    memberCount: 120,
    iconURL: () => null,
    client,
    channels: {
      cache: channels,
      async fetch(id) {
        const channel = channels.get(String(id));
        if (!channel) throw discordError(10003, 'Unknown Channel', 404);
        return channel;
      },
    },
    roles: {
      everyone: { id: guildId, name: '@everyone', position: 0, managed: false },
      cache: roles,
      fetch: async (id) => (id === undefined ? new Collection(roles) : roles.get(String(id)) || null),
    },
    members: {
      me,
      cache: members,
      async fetch(query) {
        if (query === undefined) return new Collection(members);
        const id = String(typeof query === 'object' ? query.user : query);
        const found = members.get(id);
        if (!found) throw discordError(10007, 'Unknown Member', 404);
        return found;
      },
    },
    async fetchAuditLogs({ type } = {}) {
      const list = auditEntries.filter((entry) => type === undefined || entry.action === type);
      return { entries: new Collection(list.map((entry) => [entry.id, entry])) };
    },
  };
  me.guild = guild;
  roles.set(guildId, guild.roles.everyone);
  client.guilds.cache.set(guildId, guild);

  function makeMessage(channel, body, authorId = botId) {
    const id = nextId();
    const message = {
      id,
      channelId: channel.id,
      channel,
      guild,
      author: { id: authorId },
      flags: { bitfield: Number(body.flags || 0) },
      content: body.content || null,
      embeds: embedJson(body.embeds),
      attachments: new Collection(attachmentsOf(body.files)),
      components: snapshot(body.components),
      allowedMentions: body.allowedMentions ?? null,
      async edit(next) {
        if (channel.failNext.edit) {
          const error = channel.failNext.edit;
          channel.failNext.edit = null;
          throw error;
        }
        const before = { flags: message.flags, content: message.content, embeds: message.embeds, attachments: message.attachments, components: message.components };
        if (next.flags !== undefined && (message.flags.bitfield & V2) && !(Number(next.flags || 0) & V2)) {
          throw discordError(50035, 'Invalid Form Body: the Components V2 flag cannot be removed', 400);
        }
        if (next.components !== undefined) message.components = snapshot(next.components);
        if (next.flags !== undefined) message.flags = { bitfield: Number(next.flags || 0) };
        if (next.content !== undefined) message.content = next.content;
        if (next.embeds !== undefined) message.embeds = embedJson(next.embeds);
        if (next.files !== undefined || next.attachments !== undefined) {
          // As in Discord: listed attachments are kept, new files are added, the rest removed.
          const kept = new Collection((next.attachments || [])
            .map((item) => String(item?.id ?? item))
            .filter((attachmentId) => message.attachments.has(attachmentId))
            .map((attachmentId) => [attachmentId, message.attachments.get(attachmentId)]));
          for (const [attachmentId, attachment] of attachmentsOf(next.files)) kept.set(attachmentId, attachment);
          message.attachments = kept;
        }
        try {
          assertShape(message);
        } catch (error) {
          Object.assign(message, before);
          throw error;
        }
        log.edits += 1;
        return message;
      },
      async delete() {
        if (!channel.store.has(id)) throw discordError(10008, 'Unknown Message', 404);
        channel.store.delete(id);
        log.deleted += 1;
      },
    };
    assertShape(message);
    channel.store.set(id, message);
    return message;
  }

  /**
   * visibleTo: role IDs (the guild ID is @everyone) that can view the channel.
   * botPermissions: permission names EREBUS has there (default: all).
   */
  function addChannel({ id = nextId(), name = 'panels', type = 0, visibleTo = [], botPermissions = ALL_PERMISSIONS, memberAllows = [] } = {}) {
    const channel = {
      id,
      name,
      type,
      guildId,
      guild,
      client,
      isTextBased: () => [0, 5].includes(type),
      visibleTo: new Set(visibleTo.map(String)),
      botPermissions: new Set(botPermissions),
      store: new Map(),
      failNext: { send: null, edit: null, fetch: null },
      permissionsFor(target) {
        if (!target) return null;
        if (String(target.id) === botId) return permissionSet(channel.botPermissions);
        const visible = channel.visibleTo.has(String(target.id));
        return permissionSet(visible ? ['ViewChannel'] : []);
      },
      get permissionOverwrites() {
        const cache = new Map();
        for (const roleId of channel.visibleTo) {
          if (roleId === guildId) continue;
          cache.set(roleId, { id: roleId, type: OverwriteType.Role, allow: permissionSet(['ViewChannel']) });
        }
        for (const memberId of memberAllows) cache.set(String(memberId), { id: String(memberId), type: OverwriteType.Member, allow: permissionSet(['ViewChannel']) });
        return { cache };
      },
      messages: {
        async fetch(query) {
          if (channel.failNext.fetch) {
            const error = channel.failNext.fetch;
            channel.failNext.fetch = null;
            throw error;
          }
          const single = typeof query === 'string' ? query : query?.message;
          if (single) {
            const found = channel.store.get(String(single));
            if (!found) throw discordError(10008, 'Unknown Message', 404);
            return found;
          }
          return new Collection(channel.store);
        },
        async delete(messageId) {
          const found = channel.store.get(String(messageId));
          if (!found) throw discordError(10008, 'Unknown Message', 404);
          await found.delete();
        },
      },
      async send(body) {
        if (channel.failNext.send) {
          const error = channel.failNext.send;
          channel.failNext.send = null;
          throw error;
        }
        const message = makeMessage(channel, body);
        log.sent += 1;
        return message;
      },
      /** Post as someone else (for foreign-message tests). */
      postAs(authorId, body) {
        return makeMessage(channel, body, authorId);
      },
      /** Messages in posting order. */
      posted() {
        return [...channel.store.values()];
      },
    };
    channels.set(id, channel);
    return channel;
  }

  /** permissions: permission names the role grants (administrator: true adds Administrator). */
  function addRole({ id = nextId(), name = 'Role', managed = false, botRole = false, administrator = false, permissions = [], position = 1 } = {}) {
    const role = {
      id,
      name,
      position,
      guild,
      client,
      managed: managed || botRole,
      tags: botRole ? { botId } : null,
      permissions: permissionSet([...permissions, ...(administrator ? ['Administrator'] : [])]),
    };
    roles.set(id, role);
    return role;
  }

  async function changeRoles(member, value, reason, action) {
    if (failNext.roles) {
      const error = failNext.roles;
      failNext.roles = null;
      throw error;
    }
    const items = value instanceof Map ? [...value.values()] : Array.isArray(value) ? value : [value];
    const ids = items.map((item) => String(typeof item === 'object' ? item.id : item));
    for (const roleId of ids) {
      const role = roles.get(roleId);
      if (!role) throw discordError(10011, 'Unknown Role', 404);
      if (!me.permissions.has('ManageRoles') || role.managed || me.roles.highest.position <= (role.position ?? 0)) {
        throw discordError(50013, 'Missing Permissions', 403);
      }
    }
    for (const roleId of ids) {
      if (action === 'add') member.roles.cache.set(roleId, roles.get(roleId));
      else member.roles.cache.delete(roleId);
      roleChanges.push({ memberId: member.id, roleId, action, reason: reason ?? null });
    }
    return member;
  }

  /**
   * A member with a user. dmsOpen: false makes direct messages fail as they
   * do for members who closed them.
   */
  function addMember({
    id = nextId(), roleIds = [], username = `member${String(id).slice(-4)}`, displayName = null, bot = false,
    joinedTimestamp = Date.now(), createdTimestamp = Date.now() - 400 * 86_400_000, dmsOpen = true,
  } = {}) {
    const user = {
      id,
      bot,
      username,
      globalName: null,
      tag: username,
      createdTimestamp,
      displayAvatarURL: () => `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(id) % 6n)}.png`,
      async send(body) {
        if (!dmsOpen) throw discordError(50007, 'Cannot send messages to this user', 403);
        dms.push({ userId: id, body });
        return { id: nextId() };
      },
    };
    users.set(id, user);
    const cache = new Collection(roleIds.map((roleId) => [String(roleId), roles.get(String(roleId)) || { id: String(roleId), position: 0, permissions: permissionSet([]) }]));
    const member = {
      id,
      user,
      guild,
      client,
      displayName: displayName || username,
      joinedTimestamp,
      communicationDisabledUntilTimestamp: null,
      get permissions() {
        return permissionSet([...cache.values()].flatMap((role) => role.permissions?.toArray?.() || []));
      },
      get manageable() {
        return id !== ownerId && me.roles.highest.position > member.roles.highest.position;
      },
      roles: {
        cache,
        get highest() {
          return [...cache.values()].reduce((top, role) => ((role.position ?? 0) > (top.position ?? 0) ? role : top), guild.roles.everyone);
        },
        add: (value, reason) => changeRoles(member, value, reason, 'add'),
        remove: (value, reason) => changeRoles(member, value, reason, 'remove'),
      },
    };
    members.set(id, member);
    return member;
  }

  /** Add an entry to the server audit log (newest first, as Discord returns them). */
  function recordAudit({ type, executorId, targetId, at = Date.now() }) {
    const executor = users.get(String(executorId)) || { id: String(executorId), tag: 'unknown' };
    auditEntries.unshift({ id: nextId(), action: type, createdTimestamp: at, executor, target: { id: String(targetId) } });
  }

  /**
   * A button, select menu or modal interaction from `member`. Every response
   * is recorded; `update`, and `editReply` after `deferUpdate`, edit the
   * source message, as they do on Discord.
   */
  function interaction({ kind = 'button', customId, member, channel = null, message = null, values = [], fields = {} }) {
    const responses = [];
    let mode = null;
    const it = {
      id: nextId(),
      applicationId: botId,
      customId,
      guild,
      guildId,
      client,
      channel,
      channelId: channel?.id ?? message?.channelId ?? null,
      message,
      user: member.user,
      member,
      values,
      createdTimestamp: Date.now(),
      deferred: false,
      replied: false,
      responses,
      fields: { getTextInputValue: (key) => String(fields[key] ?? '') },
      isChatInputCommand: () => false,
      isAutocomplete: () => false,
      isButton: () => kind === 'button',
      isAnySelectMenu: () => kind === 'select',
      isStringSelectMenu: () => kind === 'select',
      isModalSubmit: () => kind === 'modal',
      isRepliable: () => true,
      inGuild: () => true,
      async reply(body) {
        it.replied = true;
        mode = 'reply';
        responses.push({ type: 'reply', body });
        return { id: nextId() };
      },
      async deferReply(body) {
        it.deferred = true;
        mode = 'reply';
        responses.push({ type: 'deferReply', body });
      },
      async deferUpdate() {
        it.deferred = true;
        mode = 'update';
        responses.push({ type: 'deferUpdate' });
      },
      async update(body) {
        it.replied = true;
        mode = 'update';
        responses.push({ type: 'update', body });
        if (message) await message.edit(body);
      },
      async editReply(body) {
        responses.push({ type: 'editReply', body });
        if (mode === 'update' && message) await message.edit(body);
        return { id: nextId() };
      },
      async followUp(body) {
        responses.push({ type: 'followUp', body });
        return { id: nextId() };
      },
      async showModal(modal) {
        responses.push({ type: 'showModal', body: modal });
      },
    };
    return it;
  }

  return {
    client, guild, me, guildId, botId, ownerId, log, roleChanges, dms, failNext,
    addChannel, addRole, addMember, recordAudit, interaction,
  };
}

module.exports = { fakeServer, discordError, nextId, permissionSet, ALL_PERMISSIONS };
