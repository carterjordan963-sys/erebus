'use strict';

/**
 * Feature flows against the simulated server (tests/helpers/fakeDiscord.js):
 * role panels, applications and appeals, server logs, member onboarding,
 * anti-raid and anti-nuke detection, and posted reviews.
 *
 * Interactions go through the real router (route policies and response
 * presentation included). Gateway events go through the real event hub, so
 * every module listening to an event runs, in production order, and a
 * failure in any of them is reported by the test.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { Events, AuditLogEvent, Collection } = require('discord.js');
const { connect, close, migrate, db } = require('../src/db/connection');
const { fakeServer, discordError, permissionSet, nextId } = require('./helpers/fakeDiscord');
const ui = require('../src/ui/components');
const presentation = require('../src/ui/presentation');
const settings = require('../src/core/settings');
const authz = require('../src/security/authz');
const { hub } = require('../src/core/events');

const V2 = ui.FLAGS.IS_COMPONENTS_V2;
const EPHEMERAL = ui.FLAGS.EPHEMERAL;

test.beforeEach(() => {
  connect(':memory:');
  migrate({ backup: false });
  require('./helpers/runtime').mountOnce();
});
test.afterEach(() => close());

/* ---------------------------------------------------------------- helpers */

/** Run an interaction the way the gateway does, letting errors surface. */
async function run(interaction) {
  presentation.install(interaction);
  await require('../src/core/interactions').dispatch(interaction);
  return interaction;
}

/** Dispatch a gateway event to every subscriber; returns the subscribers that failed. */
async function emit(event, ...args) {
  const before = new Map(hub.report().map((stat) => [stat.label, stat.failures]));
  await hub.dispatch(event, args);
  return hub.report().filter((stat) => stat.failures > (before.get(stat.label) || 0)).map((stat) => `${stat.label}: ${stat.lastError}`);
}

/** Everything a payload or posted message shows, as text. */
function shown(body) {
  const out = [];
  ui.walk(body?.components || [], (component) => {
    if (component.type === ui.TYPES.TEXT_DISPLAY) out.push(component.content);
    if (component.type === ui.TYPES.BUTTON) out.push(`[${component.label}]`);
  });
  for (const raw of body?.embeds || []) {
    const embed = typeof raw?.toJSON === 'function' ? raw.toJSON() : raw;
    out.push(embed.author?.name, embed.title, embed.description, ...(embed.fields || []).flatMap((field) => [field.name, field.value]), embed.footer?.text);
  }
  return out.filter(Boolean).join('\n');
}

function controlIds(body) {
  const ids = [];
  ui.walk(body?.components || [], (component) => { if (component.custom_id) ids.push(component.custom_id); });
  return ids;
}

function selectValues(body) {
  let values = [];
  ui.walk(body?.components || [], (component) => {
    if (component.type === ui.TYPES.STRING_SELECT) values = component.options.map((option) => option.value);
  });
  return values;
}

const lastBody = (interaction) => interaction.responses.at(-1)?.body;
const flagsOf = (body) => Number(body?.flags?.bitfield ?? body?.flags ?? 0);

/* ============================================================ role panels */

function panelServer() {
  const server = fakeServer();
  const channel = server.addChannel({ name: 'roles', visibleTo: [server.guildId] });
  return { server, channel, actorId: server.ownerId, rolePanels: require('../src/systems/rolePanels') };
}

test('role panels offer only ordinary roles below EREBUS, and say why a role is refused', () => {
  const { server, rolePanels } = panelServer();
  const { guild } = server;
  const ordinary = server.addRole({ name: 'Gamer', position: 3 });
  const integration = server.addRole({ name: 'Bot role', botRole: true, position: 4 });
  const powerful = ['ManageMessages', 'ModerateMembers', 'BanMembers', 'ManageRoles', 'MentionEveryone']
    .map((permission) => server.addRole({ name: permission, permissions: [permission], position: 4 }));
  const admins = server.addRole({ name: 'Admins', administrator: true, position: 4 });
  const above = server.addRole({ name: 'Above', position: 100 });
  const memberRole = server.addRole({ name: 'Member', position: 2 });
  const staffRole = server.addRole({ name: 'Staff', position: 2 });
  settings.set(guild.id, 'roles.member', memberRole.id);
  authz.assignRole(guild.id, staffRole.id, 'staff');

  assert.equal(rolePanels.roleProblem(guild, ordinary), null, 'an ordinary role below EREBUS can be offered');
  assert.match(rolePanels.roleProblem(guild, guild.roles.everyone), /@everyone cannot be offered/);
  assert.match(rolePanels.roleProblem(guild, integration), /managed by an integration/);
  for (const role of [...powerful, admins]) {
    assert.match(rolePanels.roleProblem(guild, role), /moderation or administration permissions/, role.name);
  }
  assert.match(rolePanels.roleProblem(guild, above), /not below EREBUS/);
  assert.match(rolePanels.roleProblem(guild, memberRole), /automatic Member role/);
  assert.match(rolePanels.roleProblem(guild, staffRole), /has the Staff access tier/);
  assert.match(rolePanels.roleProblem(guild, null), /no longer exists/);
  server.me.permissions = permissionSet(['ViewChannel', 'SendMessages']);
  assert.match(rolePanels.roleProblem(guild, ordinary), /lacks the Manage Roles permission/);
});

test('role panel definitions are validated before anything is saved', () => {
  const { server, channel, actorId, rolePanels } = panelServer();
  const make = (overrides = {}) => rolePanels.create(server.guild, { key: 'games', title: 'Games', channelId: channel.id, actorId, ...overrides });
  assert.throws(() => make({ key: 'Bad Key!' }), /short key/);
  assert.throws(() => make({ mode: 'random' }), /toggle, single or add-only/);
  assert.throws(() => make({ maxRoles: 0 }), /between 1 and 25/);
  assert.throws(() => make({ maxRoles: 26 }), /between 1 and 25/);
  make();
  assert.throws(() => make(), /already exists/);

  const helpers = server.addRole({ name: 'Helpers', permissions: ['ManageMessages'], position: 3 });
  const gamer = server.addRole({ name: 'Gamer', position: 3 });
  assert.throws(() => rolePanels.addOption(server.guild, 'games', { role: helpers, actorId }), /cannot be offered: <@&\d+> has moderation or administration permissions/);
  assert.throws(() => rolePanels.addOption(server.guild, 'nothing', { role: gamer, actorId }), /no role panel called/);
  assert.throws(() => rolePanels.addOption(server.guild, 'games', { role: gamer, emoji: 'not an emoji', actorId }), /single emoji/);

  const added = rolePanels.addOption(server.guild, 'games', { role: gamer, emoji: '🎮', actorId });
  assert.equal(added.length, 1);
  assert.equal(added[0].label, 'Gamer', 'the label defaults to the role name');
  assert.deepEqual(JSON.parse(added[0].emoji), { name: '🎮' });
  rolePanels.addOption(server.guild, 'games', { role: gamer, label: 'Gamers', actorId });
  const options = rolePanels.options(rolePanels.menu(server.guild.id, 'games').id);
  assert.equal(options.length, 1, 'adding a role again updates it');
  assert.equal(options[0].label, 'Gamers');
  assert.throws(() => rolePanels.removeOption(server.guild, 'games', helpers.id, actorId), /not on this panel/);
});

test('a role panel is posted once, left alone while current, edited in place and re-posted if deleted', async () => {
  const { server, channel, actorId, rolePanels } = panelServer();
  const red = server.addRole({ name: 'Red', position: 3 });
  const blue = server.addRole({ name: 'Blue', position: 4 });
  rolePanels.create(server.guild, { key: 'colours', title: 'Colours', channelId: channel.id, actorId });
  const publish = () => rolePanels.publish(server.client, server.guild, 'colours', { actorId });
  await assert.rejects(publish(), /at least one role/);
  rolePanels.addOption(server.guild, 'colours', { role: red, actorId });

  const first = await publish();
  assert.equal(first.outcome, 'created');
  const message = channel.store.get(first.messageId);
  assert.ok(message.flags.bitfield & V2, 'posted as a Components V2 card');
  assert.deepEqual(selectValues(message), [red.id]);
  assert.match(shown(message), /Colours/);

  assert.equal((await publish()).outcome, 'current');
  assert.equal(server.log.edits, 0, 'an unchanged panel is not edited');

  rolePanels.addOption(server.guild, 'colours', { role: blue, actorId });
  const second = await publish();
  assert.equal(second.outcome, 'updated');
  assert.equal(second.messageId, first.messageId, 'edited in place');
  assert.equal(channel.store.size, 1);
  assert.deepEqual(selectValues(channel.store.get(first.messageId)), [red.id, blue.id]);

  await message.delete();
  const third = await publish();
  assert.equal(third.outcome, 'created', 'a deleted panel is posted again');
  assert.notEqual(third.messageId, first.messageId);
  assert.equal(channel.store.size, 1);

  channel.botPermissions.delete('SendMessages');
  await assert.rejects(publish(), /EREBUS needs SendMessages in <#\d+>/);
});

test('members add and remove panel roles from the menu, within the panel limit', async () => {
  const { server, channel, actorId, rolePanels } = panelServer();
  const [red, blue, green] = ['Red', 'Blue', 'Green'].map((name, index) => server.addRole({ name, position: 3 + index }));
  const panel = rolePanels.create(server.guild, { key: 'colours', title: 'Colours', channelId: channel.id, maxRoles: 2, actorId });
  for (const role of [red, blue, green]) rolePanels.addOption(server.guild, 'colours', { role, actorId });
  const { messageId } = await rolePanels.publish(server.client, server.guild, 'colours', { actorId });
  const message = channel.store.get(messageId);
  const member = server.addMember();
  const held = () => [red, blue, green].filter((role) => member.roles.cache.has(role.id)).map((role) => role.id);
  const pick = (values) => run(server.interaction({ kind: 'select', customId: `e3:roles:pick:${panel.id}`, member, channel, message, values }));

  let it = await pick([red.id, blue.id]);
  assert.deepEqual(held(), [red.id, blue.id]);
  assert.equal(it.responses[0].type, 'deferReply');
  assert.ok(flagsOf(it.responses[0].body) & EPHEMERAL, 'the answer is private');
  assert.match(shown(lastBody(it)), new RegExp(`Added <@&${red.id}>, <@&${blue.id}>`));

  await assert.rejects(pick([green.id]), /up to 2 roles from this panel/);
  assert.deepEqual(held(), [red.id, blue.id], 'nothing changed');

  await pick([red.id]);
  assert.deepEqual(held(), [blue.id], 'picking a role you hold removes it');
  await pick([green.id]);
  assert.deepEqual(held(), [blue.id, green.id]);

  it = await run(server.interaction({ kind: 'button', customId: `e3:roles:clear:${panel.id}`, member, channel, message }));
  assert.deepEqual(held(), []);
  assert.match(shown(lastBody(it)), /Removed/);

  const elsewhere = server.addRole({ name: 'Not on the panel', position: 3 });
  it = await pick([elsewhere.id]);
  assert.equal(member.roles.cache.has(elsewhere.id), false, 'a value that is not on the panel is ignored');
  assert.match(shown(lastBody(it)), /Nothing changed/);
  assert.ok(server.roleChanges.length > 0 && server.roleChanges.every((change) => change.reason === 'Role panel colours'));
});

test('single-choice panels swap the role and add-only panels never take one away', async () => {
  const { server, channel, actorId, rolePanels } = panelServer();
  const red = server.addRole({ name: 'Red', position: 3 });
  const blue = server.addRole({ name: 'Blue', position: 4 });
  const pings = server.addRole({ name: 'Pings', position: 5 });
  const single = rolePanels.create(server.guild, { key: 'team', title: 'Team', channelId: channel.id, mode: 'single', actorId });
  for (const role of [red, blue]) rolePanels.addOption(server.guild, 'team', { role, actorId });
  const addOnly = rolePanels.create(server.guild, { key: 'pings', title: 'Pings', channelId: channel.id, mode: 'add-only', actorId });
  rolePanels.addOption(server.guild, 'pings', { role: pings, actorId });
  const pingPanel = channel.store.get((await rolePanels.publish(server.client, server.guild, 'pings', { actorId })).messageId);
  assert.ok(!controlIds(pingPanel).some((id) => id.startsWith('e3:roles:clear:')), 'an add-only panel has no remove button');

  const member = server.addMember({ roleIds: [red.id] });
  const pick = (panel, values) => run(server.interaction({ kind: 'select', customId: `e3:roles:pick:${panel.id}`, member, channel, values }));
  await pick(single, [blue.id]);
  assert.equal(member.roles.cache.has(blue.id), true);
  assert.equal(member.roles.cache.has(red.id), false, 'the other role from the panel was replaced');
  const again = await pick(single, [blue.id]);
  assert.equal(member.roles.cache.has(blue.id), true, 'picking the role you have keeps it');
  assert.match(shown(lastBody(again)), /Nothing changed/);

  await pick(addOnly, [pings.id]);
  await pick(addOnly, [pings.id]);
  assert.equal(member.roles.cache.has(pings.id), true, 'add-only roles are not removed by picking them again');
  await assert.rejects(run(server.interaction({ kind: 'button', customId: `e3:roles:clear:${addOnly.id}`, member, channel })), /cannot be removed here/);
  assert.equal(member.roles.cache.has(pings.id), true);
});

test('panel roles are checked again on every use: required role, power gained since, role moved above EREBUS', async () => {
  const { server, channel, actorId, rolePanels } = panelServer();
  const verified = server.addRole({ name: 'Verified', position: 2 });
  const alpha = server.addRole({ name: 'Alpha', position: 3 });
  const beta = server.addRole({ name: 'Beta', position: 4 });
  const panel = rolePanels.create(server.guild, { key: 'extras', title: 'Extras', channelId: channel.id, requiredRoleId: verified.id, actorId });
  // Two options may share a label; a refusal for one must not block the other.
  rolePanels.addOption(server.guild, 'extras', { role: alpha, label: 'Same', actorId });
  rolePanels.addOption(server.guild, 'extras', { role: beta, label: 'Same', actorId });
  const pick = (member, values) => run(server.interaction({ kind: 'select', customId: `e3:roles:pick:${panel.id}`, member, channel, values }));

  const outsider = server.addMember();
  await assert.rejects(pick(outsider, [alpha.id]), new RegExp(`You need <@&${verified.id}> to use this panel`));

  const member = server.addMember({ roleIds: [verified.id] });
  beta.permissions = permissionSet(['ManageMessages']);
  let it = await pick(member, [alpha.id, beta.id]);
  assert.equal(member.roles.cache.has(alpha.id), true, 'the safe role is given');
  assert.equal(member.roles.cache.has(beta.id), false, 'a role that gained moderation permissions is not handed out');
  assert.match(shown(lastBody(it)), new RegExp(`Not changed: Same: <@&${beta.id}> has moderation or administration permissions`));

  alpha.position = 150;
  it = await pick(member, [alpha.id]);
  assert.equal(member.roles.cache.has(alpha.id), true);
  assert.match(shown(lastBody(it)), new RegExp(`Not changed: Same: <@&${alpha.id}> is not below EREBUS`), 'a role EREBUS cannot remove is reported, not dropped silently');
});

test('temporary roles follow the same safety rules and expire on time', async () => {
  const tempRoles = require('../src/systems/tempRoles');
  const server = fakeServer();
  const modRole = server.addRole({ name: 'Moderators', position: 30 });
  const adminRole = server.addRole({ name: 'Admins', position: 40 });
  authz.assignRole(server.guildId, modRole.id, 'moderator');
  authz.assignRole(server.guildId, adminRole.id, 'admin');
  const moderator = server.addMember({ roleIds: [modRole.id] });
  const admin = server.addMember({ roleIds: [adminRole.id] });
  const vip = server.addRole({ name: 'VIP', position: 5 });
  const helpers = server.addRole({ name: 'Helpers', permissions: ['KickMembers'], position: 6 });
  const senior = server.addRole({ name: 'Senior', position: 35 });
  const target = server.addMember();
  const by = (member) => ({ guild: server.guild, member, user: member.user });
  const hour = 3_600_000;

  await tempRoles.grant(by(moderator), { member: target, role: vip, durationMs: hour, reason: 'Event host' });
  assert.equal(target.roles.cache.has(vip.id), true);
  await assert.rejects(tempRoles.grant(by(moderator), { member: target, role: helpers, durationMs: hour }), /needs the Administrator tier/);
  await tempRoles.grant(by(admin), { member: target, role: helpers, durationMs: hour });
  assert.equal(target.roles.cache.has(helpers.id), true, 'an Administrator can grant a role with moderation permissions');
  await assert.rejects(tempRoles.grant(by(moderator), { member: target, role: senior, durationMs: hour }), /not below your highest role/);
  await assert.rejects(tempRoles.grant(by(moderator), { member: target, role: vip, durationMs: 60_000 }), /at least 10 minutes/);

  assert.deepEqual(await tempRoles.sweep(server.client, Date.now() + 2 * hour), { due: 2, expired: 2 });
  assert.equal(target.roles.cache.has(vip.id), false);
  assert.equal(target.roles.cache.has(helpers.id), false);
});

/* ================================================== applications, appeals */

function formsServer() {
  const server = fakeServer();
  const review = server.addChannel({ name: 'applications-review' });
  const appeals = server.addChannel({ name: 'appeals-review' });
  settings.set(server.guildId, 'channels.applicationReview', review.id);
  settings.set(server.guildId, 'channels.appealReview', appeals.id);
  const people = {};
  for (const [tier, position] of [['staff', 10], ['manager', 11], ['moderator', 12], ['admin', 13]]) {
    const role = server.addRole({ name: tier, position });
    authz.assignRole(server.guildId, role.id, tier);
    people[tier] = server.addMember({ roleIds: [role.id], username: tier });
  }
  return { server, review, appeals, ...people, applications: require('../src/systems/applications') };
}

function submit(server, member, kind, answers = {}) {
  const form = require('../src/systems/applications').FORMS[kind];
  const fields = Object.fromEntries(form.fields.map((field) => [field.id, answers[field.id] ?? `An answer to “${field.label}”`]));
  return run(server.interaction({ kind: 'modal', customId: `e3:apply:submit:${kind}`, member, fields }));
}

const latestApplication = (member) => db().prepare('SELECT * FROM applications WHERE user_id = ? ORDER BY id DESC').get(member.id);
const eventTypes = (row) => require('../src/systems/applications').history(row.id).map((event) => event.event_type);

function decide(server, member, channel, row, action, message = channel.store.get(row.message_id)) {
  return run(server.interaction({ kind: 'button', customId: `e3:apply:${action}:${row.id}`, member, channel, message }));
}

test('an application reaches the private review channel with decision buttons, and the queue cannot be flooded', async () => {
  const { server, review } = formsServer();
  const applicant = server.addMember({ username: 'applicant' });
  let it = await submit(server, applicant, 'partnership');
  const row = latestApplication(applicant);
  assert.equal(row.status, 'pending');
  assert.equal(row.channel_id, review.id);
  const posted = review.store.get(row.message_id);
  assert.ok(posted, 'the review message was posted');
  assert.deepEqual(controlIds(posted), [`e3:apply:approve:${row.id}`, `e3:apply:deny:${row.id}`]);
  assert.match(shown(posted), /Partnership/);
  assert.match(shown(posted), /Waiting for review/);
  assert.deepEqual(posted.allowedMentions, { parse: [] }, 'answers never ping anyone');
  assert.deepEqual(eventTypes(row), ['submitted']);
  assert.ok(flagsOf(it.responses[0].body) & EPHEMERAL);
  assert.match(shown(lastBody(it)), /was received \(#\d+\)/);

  await submit(server, applicant, 'creator');
  it = await submit(server, applicant, 'staff');
  assert.match(shown(lastBody(it)), /already have submissions waiting/);
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM applications WHERE user_id = ?').get(applicant.id).n, 2, 'at most two pending submissions');

  const elsewhere = fakeServer();
  const visitor = elsewhere.addMember();
  it = await submit(elsewhere, visitor, 'staff');
  assert.match(shown(lastBody(it)), /not set up yet/);
});

test('a submission that cannot reach the review channel is closed, recorded and the member is told', async () => {
  const { server, review } = formsServer();
  const applicant = server.addMember();
  review.failNext.send = discordError(50013, 'Missing Permissions', 403);
  const it = await submit(server, applicant, 'creator');
  const row = latestApplication(applicant);
  assert.equal(row.status, 'denied');
  assert.match(row.review_note, /Could not be delivered/);
  assert.deepEqual(eventTypes(row), ['submitted', 'delivery-failed']);
  assert.match(shown(lastBody(it)), /could not reach the review channel/);
  assert.equal(review.store.size, 0);
});

test('decisions need the form’s tier, happen once, close the review message and tell the applicant', async () => {
  const { server, review, staff, manager } = formsServer();
  const applicant = server.addMember();
  await submit(server, applicant, 'staff');
  const row = latestApplication(applicant);
  const message = review.store.get(row.message_id);

  await assert.rejects(decide(server, staff, review, row, 'approve'), /Staff application decisions need the Staff Manager tier/);
  assert.equal(latestApplication(applicant).status, 'pending');

  const stray = await review.send({ content: 'Unrelated message' });
  await assert.rejects(decide(server, manager, review, row, 'approve', stray), /not its review message/);

  await decide(server, manager, review, row, 'approve');
  const decided = latestApplication(applicant);
  assert.equal(decided.status, 'approved');
  assert.equal(decided.reviewed_by, manager.id);
  assert.deepEqual(controlIds(message), [], 'the decision buttons are removed');
  assert.match(shown(message), /Approved/);
  assert.match(shown(message), new RegExp(`<@${manager.id}>`));
  assert.deepEqual(eventTypes(decided), ['submitted', 'approved']);
  assert.equal(server.dms.length, 1);
  assert.equal(server.dms[0].userId, applicant.id);
  assert.match(shown(server.dms[0].body), /was approved/);

  await assert.rejects(decide(server, manager, review, row, 'deny'), /already decided/);
  assert.equal(latestApplication(applicant).status, 'approved');
});

test('approval gives the follow-up role only when it is safe, and records why when it cannot', async () => {
  const { server, review, staff, admin } = formsServer();
  const partner = server.addRole({ name: 'Partner', position: 5 });
  settings.set(server.guildId, 'application.role.partnership', partner.id);
  const approve = async (member, reviewer = staff) => {
    await submit(server, member, 'partnership');
    const row = latestApplication(member);
    return decide(server, reviewer, review, row, 'approve');
  };

  const first = server.addMember();
  await approve(first);
  assert.equal(first.roles.cache.has(partner.id), true);
  assert.match(latestApplication(first).review_note, /was given/);

  const powerful = server.addRole({ name: 'Partner managers', permissions: ['ManageRoles'], position: 6 });
  settings.set(server.guildId, 'application.role.partnership', powerful.id);
  const second = server.addMember();
  await assert.rejects(approve(second), /needs the Administrator tier/);
  assert.equal(latestApplication(second).status, 'pending', 'nothing was decided');
  await decide(server, admin, review, latestApplication(second), 'approve');
  assert.equal(second.roles.cache.has(powerful.id), true, 'an Administrator can approve it');

  settings.set(server.guildId, 'application.role.partnership', nextId());
  const third = server.addMember();
  await approve(third);
  assert.equal(latestApplication(third).status, 'approved');
  assert.match(latestApplication(third).review_note, /could not be given/, 'a deleted follow-up role is reported');

  settings.set(server.guildId, 'application.role.partnership', partner.id);
  const leaver = server.addMember();
  await submit(server, leaver, 'partnership');
  server.guild.members.cache.delete(leaver.id);
  await decide(server, staff, review, latestApplication(leaver), 'approve');
  assert.match(latestApplication(leaver).review_note, /no longer in the server/);

  const quiet = server.addMember({ dmsOpen: false });
  const it = await approve(quiet);
  assert.ok(it.responses.some((response) => response.type === 'followUp' && /could not be notified/.test(shown(response.body))));
});

test('appeals are decided by the Moderator tier, link the case they name and never grant a role', async () => {
  const { server, appeals, manager, moderator } = formsServer();
  const anyRole = server.addRole({ name: 'Should not be given', position: 5 });
  settings.set(server.guildId, 'application.role.appeal', anyRole.id);
  const member = server.addMember();
  db().prepare(`INSERT INTO cases (guild_id, case_no, kind, user_id, moderator_id, reason, active, created_at, status)
    VALUES (?, 42, 'ban', ?, ?, 'Spam links', 1, ?, 'applied')`).run(server.guildId, member.id, moderator.id, Date.now());

  await submit(server, member, 'appeal', { decision: 'Case #42' });
  const row = latestApplication(member);
  const message = appeals.store.get(row.message_id);
  assert.ok(message, 'appeals go to the appeal review channel');
  assert.match(shown(message), /Linked case/);
  assert.match(shown(message), /#42 ban/);
  assert.match(shown(message), /\[Accept appeal\]/);

  await assert.rejects(decide(server, manager, appeals, row, 'approve'), /Appeal decisions need the Moderator tier/,
    'the Staff Manager lane does not decide appeals');
  await decide(server, moderator, appeals, row, 'approve');
  assert.equal(latestApplication(member).status, 'approved');
  assert.equal(member.roles.cache.has(anyRole.id), false);
  assert.match(shown(server.dms.at(-1).body), /appeal was accepted/);
});

/* ================================================================ logging */

function loggingMessage(server, author, channelId, content) {
  return { id: nextId(), guild: server.guild, client: server.client, author: author.user, channelId, content, partial: false };
}

test('log events reach their own destination or the default one, and message logs need their own channel', async () => {
  const server = fakeServer();
  const fallback = server.addChannel({ name: 'logs' });
  const joins = server.addChannel({ name: 'join-log' });
  settings.set(server.guildId, 'logging.default', fallback.id);
  settings.set(server.guildId, 'logging.member.join', joins.id);
  const member = server.addMember({ username: 'newcomer', createdTimestamp: Date.now() - 2 * 86_400_000 });

  assert.deepEqual(await emit(Events.GuildMemberAdd, member), []);
  assert.equal(joins.store.size, 1);
  assert.match(shown(joins.posted()[0]), /Member joined/);
  assert.match(shown(joins.posted()[0]), /New account \(under 7 days old\)/);
  assert.equal(fallback.store.size, 0);
  assert.equal(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE guild_id = ? AND kind = 'member.join' AND target_id = ?").get(server.guildId, member.id).n, 1,
    'the join is also kept in the audit trail');

  assert.deepEqual(await emit(Events.GuildMemberRemove, member), []);
  assert.match(shown(fallback.posted().at(-1)), /Member left/);

  const said = loggingMessage(server, member, fallback.id, 'hello there');
  const before = fallback.store.size;
  assert.deepEqual(await emit(Events.MessageDelete, said), []);
  assert.equal(fallback.store.size, before, 'message logs are off until they have their own destination');

  const messageLog = server.addChannel({ name: 'message-log' });
  settings.set(server.guildId, 'logging.messages', messageLog.id);
  assert.deepEqual(await emit(Events.MessageDelete, said), []);
  assert.match(shown(messageLog.posted()[0]), /Message deleted[\s\S]*hello there/);
  assert.deepEqual(await emit(Events.MessageUpdate, { ...said, partial: true, content: null }, { ...said, content: 'edited text' }), []);
  assert.match(shown(messageLog.posted()[1]), /Message edited[\s\S]*Not cached[\s\S]*edited text/);
  await emit(Events.MessageDelete, { ...said, author: { id: nextId(), bot: true } });
  await emit(Events.MessageUpdate, said, { ...said });
  assert.equal(messageLog.store.size, 2, 'bot messages and unchanged edits are not logged');

  const role = server.addRole({ name: 'Fresh' });
  assert.deepEqual(await emit(Events.GuildRoleCreate, role), []);
  assert.match(shown(fallback.posted().at(-1)), /Role created/, 'role events fall back to the channels destination (5.x behaviour), then the default');
  const roleLog = server.addChannel({ name: 'role-log' });
  settings.set(server.guildId, 'logging.roles', roleLog.id);
  assert.deepEqual(await emit(Events.GuildRoleUpdate, { ...role, permissions: permissionSet([]) }, { ...role, permissions: permissionSet(['BanMembers']) }), []);
  assert.match(shown(roleLog.posted()[0]), /Sensitive permissions added/);
  await emit(Events.GuildRoleUpdate, { ...role, permissions: permissionSet(['BanMembers']) }, { ...role, permissions: permissionSet(['BanMembers', 'AddReactions']) });
  assert.equal(roleLog.store.size, 1, 'a harmless permission change is not logged');

  assert.deepEqual(await emit(Events.GuildBanAdd, { guild: server.guild, client: server.client, user: member.user }), []);
  assert.match(shown(fallback.posted().at(-1)), /Member banned/);

  const updated = { ...member, roles: { cache: new Collection([[role.id, role]]) }, communicationDisabledUntilTimestamp: Date.now() + 3_600_000 };
  const previous = { ...member, roles: { cache: new Collection() }, communicationDisabledUntilTimestamp: null };
  assert.deepEqual(await emit(Events.GuildMemberUpdate, previous, updated), []);
  assert.match(shown(fallback.posted().at(-1)), new RegExp(`Member updated[\\s\\S]*Roles added[\\s\\S]*<@&${role.id}>[\\s\\S]*Timeout`));
});

test('log destinations are checked: deleted channels, missing permissions and log channels everyone can read', () => {
  const logging = require('../src/systems/logging');
  const server = fakeServer();
  const ok = server.addChannel({ name: 'private-log' });
  const noEmbeds = server.addChannel({ name: 'no-embeds', botPermissions: ['ViewChannel', 'SendMessages'] });
  const open = server.addChannel({ name: 'public-log', visibleTo: [server.guildId] });
  settings.set(server.guildId, 'logging.default', ok.id);
  settings.set(server.guildId, 'logging.messages', noEmbeds.id);
  settings.set(server.guildId, 'logging.moderation.ban', open.id);
  settings.set(server.guildId, 'logging.channels', nextId());
  assert.deepEqual(logging.validateDestinations(server.guild).map((entry) => [entry.kind, entry.problem]).sort(), [
    ['channels', 'channel no longer exists'],
    ['messages', 'EREBUS needs EmbedLinks'],
    ['moderation.ban', '@everyone can read this log channel'],
  ]);
});

/* ============================================================= onboarding */

test('a new member gets the Member role and one welcome card that pings only them', async () => {
  const welcome = require('../src/systems/welcome');
  const server = fakeServer();
  const memberRole = server.addRole({ name: 'Member', position: 2 });
  const channel = server.addChannel({ name: 'welcome', visibleTo: [server.guildId] });
  settings.set(server.guildId, 'roles.member', memberRole.id);
  settings.set(server.guildId, 'channels.welcome', channel.id);
  const newcomer = server.addMember({ username: 'cool_name_', joinedTimestamp: 1_700_000_000_000 });
  settings.set(server.guildId, 'welcome.message', `Hi {member}, welcome to {server}. <@${newcomer.id}> is here.`);

  assert.deepEqual(await emit(Events.GuildMemberAdd, newcomer), []);
  assert.equal(newcomer.roles.cache.has(memberRole.id), true);
  assert.deepEqual(server.roleChanges.map((change) => [change.roleId, change.action, change.reason]),
    [[memberRole.id, 'add', 'EREBUS automatic Member role on join']]);

  assert.equal(channel.store.size, 1);
  const [card] = channel.posted();
  assert.ok(card.flags.bitfield & V2, 'the welcome is a Components V2 card');
  assert.deepEqual(card.allowedMentions, { parse: [], users: [newcomer.id] }, 'only the new member can be pinged');
  const text = shown(card);
  assert.deepEqual(text.match(/<@!?\d+>/g), [`<@${newcomer.id}>`], 'exactly one mention');
  assert.match(text, /Welcome to EREBUS/);
  assert.match(text, /Hi cool\\_name\\_, welcome to Test server\. cool\\_name\\_ is here\./, 'names are escaped and the template mention became the name');
  let thumbnail = null;
  ui.walk(card.components, (component) => { if (component.type === ui.TYPES.THUMBNAIL) thumbnail = component.media.url; });
  assert.equal(thumbnail, newcomer.user.displayAvatarURL());

  assert.deepEqual(await emit(Events.GuildMemberAdd, newcomer), [], 'a replayed join event is harmless');
  assert.equal(channel.store.size, 1, 'one welcome per join');
  assert.equal(server.roleChanges.length, 1);

  const preview = welcome.buildPreview(newcomer);
  assert.ok(preview.flags & V2);
  assert.match(shown(preview), /Welcome preview/);
});

test('onboarding refuses unsafe setups and says why, and a failed welcome can be retried', async () => {
  const memberRole = require('../src/systems/memberRole');
  const welcome = require('../src/systems/welcome');
  const server = fakeServer();
  const adminRole = server.addRole({ name: 'Everyone is admin', administrator: true, position: 2 });
  const highRole = server.addRole({ name: 'Too high', position: 120 });
  const newcomer = server.addMember();

  settings.set(server.guildId, 'roles.member', adminRole.id);
  assert.deepEqual(await memberRole.assignOnJoin(newcomer), { ok: false, reason: 'invalid-role' });
  settings.set(server.guildId, 'roles.member', highRole.id);
  assert.deepEqual(await memberRole.assignOnJoin(newcomer), { ok: false, reason: 'permission-or-hierarchy' });
  assert.deepEqual(await memberRole.assignOnJoin(server.addMember({ bot: true })), { skipped: 'bot' });
  assert.equal(server.roleChanges.length, 0);

  assert.deepEqual(await welcome.deliver(newcomer), { ok: false, skipped: 'not-configured' });
  const channel = server.addChannel({ name: 'welcome', botPermissions: ['ViewChannel', 'SendMessages'] });
  settings.set(server.guildId, 'channels.welcome', channel.id);
  await assert.rejects(welcome.deliver(newcomer), /Missing bot permissions in <#\d+>: EmbedLinks/);
  channel.botPermissions.add('EmbedLinks');
  const retried = await welcome.deliver(newcomer);
  assert.equal(retried.ok, true, 'the failed attempt released its key, so a retry is delivered');
  assert.equal(channel.store.size, 1);

  const later = server.addMember();
  settings.set(server.guildId, 'welcome.enabled', false);
  assert.deepEqual(await welcome.deliver(later), { ok: false, skipped: 'disabled' });
  settings.set(server.guildId, 'welcome.enabled', true);
  settings.set(server.guildId, 'channels.welcome', nextId());
  await assert.rejects(welcome.deliver(later), /not redirected to DMs/);
});

/* =============================================================== security */

test('the dangerous-permission check works on real discord.js permission sets', () => {
  const { PermissionsBitField, PermissionFlagsBits } = require('discord.js');
  const security = require('../src/systems/security');
  const role = (bits) => ({ permissions: new PermissionsBitField(bits) });
  assert.deepEqual(security.dangerousPermissionsOf(role([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])), []);
  assert.deepEqual(security.dangerousPermissionsOf(role([PermissionFlagsBits.KickMembers])), [PermissionFlagsBits.KickMembers]);
  assert.equal(security.dangerousPermissionsOf(role([PermissionFlagsBits.Administrator])).length, security.DANGEROUS_FLAGS.length,
    'Administrator counts as every one of them');
  assert.deepEqual(security.dangerousPermissionsOf(null), []);
  assert.equal(typeof security.DANGEROUS_PERMISSIONS, 'bigint', 'the bitmask stays available for permission-change checks');
});

test('a burst of joins opens one raid incident, alerts the security log and quarantines the new accounts', async () => {
  const security = require('../src/systems/security');
  const server = fakeServer();
  const logChannel = server.addChannel({ name: 'security-log' });
  const quarantine = server.addRole({ name: 'Quarantine', position: 3 });
  settings.set(server.guildId, 'logging.default', logChannel.id);
  security.save(server.guildId, { raid_threshold: 3, raid_window_ms: 60_000, raid_action: 'quarantine', quarantine_role: quarantine.id });
  const joiners = [1, 2, 3, 4].map(() => server.addMember());
  const raids = () => security.recentIncidents(server.guildId).filter((row) => row.kind === 'raid');

  for (const joiner of joiners.slice(0, 2)) assert.deepEqual(await emit(Events.GuildMemberAdd, joiner), []);
  assert.equal(raids().length, 0, 'below the threshold nothing happens');
  assert.deepEqual(await emit(Events.GuildMemberAdd, joiners[2]), []);
  assert.equal(raids().length, 1);
  assert.equal(JSON.parse(raids()[0].detail).users.length, 3);
  for (const joiner of joiners.slice(0, 3)) assert.equal(joiner.roles.cache.has(quarantine.id), true, 'identified accounts are quarantined');
  assert.ok(logChannel.posted().some((message) => /possible raid/i.test(shown(message))), 'the security log is alerted');

  assert.deepEqual(await emit(Events.GuildMemberAdd, joiners[3]), []);
  assert.equal(raids().length, 1, 'one incident per window, not one per join');
});

test('destructive actions are attributed through the audit log and contained at the threshold', async () => {
  const security = require('../src/systems/security');
  const server = fakeServer();
  const logChannel = server.addChannel({ name: 'security-log' });
  settings.set(server.guildId, 'logging.default', logChannel.id);
  const quarantine = server.addRole({ name: 'Quarantine', position: 3 });
  const moderators = server.addRole({ name: 'Moderators', permissions: ['BanMembers'], position: 20 });
  security.save(server.guildId, { nuke_threshold: 3, nuke_window_ms: 60_000, quarantine_role: quarantine.id });
  const rogue = server.addMember({ roleIds: [moderators.id], username: 'rogue' });
  const nukes = () => security.recentIncidents(server.guildId).filter((row) => row.kind === 'nuke');
  const deleteChannel = (name, executorId = rogue.id) => {
    const channel = server.addChannel({ name });
    if (executorId) server.recordAudit({ type: AuditLogEvent.ChannelDelete, executorId, targetId: channel.id });
    return channel;
  };

  const unattributed = deleteChannel('loose', null);
  assert.deepEqual(await security.inspect(server.guild, { type: AuditLogEvent.ChannelDelete, label: 'channel deleted', targetId: unattributed.id }), { skipped: 'unattributed' },
    'without an audit log entry nobody is blamed');

  for (const name of ['one', 'two']) assert.deepEqual(await emit(Events.ChannelDelete, deleteChannel(name)), []);
  assert.equal(nukes().length, 0);
  assert.deepEqual(await emit(Events.ChannelDelete, deleteChannel('three')), []);
  assert.equal(nukes().length, 1);
  assert.equal(nukes()[0].actor_id, rogue.id);
  assert.equal(rogue.roles.cache.has(moderators.id), false, 'the elevated role was removed');
  assert.equal(rogue.roles.cache.has(quarantine.id), true, 'and quarantine applied');
  assert.ok(logChannel.posted().some((message) => /destructive activity/i.test(shown(message)) && /Elevated roles removed/.test(shown(message))));

  const byOwner = deleteChannel('owner-cleanup', server.ownerId);
  assert.deepEqual(await security.inspect(server.guild, { type: AuditLogEvent.ChannelDelete, label: 'channel deleted', targetId: byOwner.id }), { skipped: 'trusted-actor' });
  const migrationBot = server.addMember({ username: 'migration-bot' });
  security.trust(server.guildId, migrationBot.id, server.ownerId, 'Moves channels during the rebuild');
  const byTrusted = deleteChannel('rebuild', migrationBot.id);
  assert.deepEqual(await security.inspect(server.guild, { type: AuditLogEvent.ChannelDelete, label: 'channel deleted', targetId: byTrusted.id }), { skipped: 'trusted-user' });
});

/* ================================================================ reviews */

test('reviews are posted as cards, decided in place, and reviews 5.x posted keep their embed layout', async () => {
  const vouches = require('../src/systems/vouches');
  const server = fakeServer();
  const supportRole = server.addRole({ name: 'Support', position: 10 });
  authz.assignRole(server.guildId, supportRole.id, 'staff');
  const queue = server.addChannel({ name: 'vouch-review', visibleTo: [supportRole.id] });
  const wall = server.addChannel({ name: 'vouches', visibleTo: [server.guildId] });
  settings.set(server.guildId, 'channels.vouchReview', queue.id);
  settings.set(server.guildId, 'channels.vouches', wall.id);
  const reviewer = server.addMember({ roleIds: [supportRole.id], username: 'helper' });
  const author = server.addMember({ username: 'customer' });

  // The private steps: each is shown as a private card, and the update keeps that format.
  const opened = await run(server.interaction({ kind: 'button', customId: 'e3:vouch:open', member: author }));
  assert.ok(flagsOf(lastBody(opened)) & V2 && flagsOf(lastBody(opened)) & EPHEMERAL);
  assert.match(shown(lastBody(opened)), /Select a team member/);
  const privateStep = { id: nextId(), channelId: null, flags: { bitfield: V2 | EPHEMERAL }, edit: async () => {} };
  const chosen = await run(server.interaction({ kind: 'select', customId: 'e3:vouch:target', member: author, message: privateStep, values: [reviewer.id] }));
  const draft = db().prepare('SELECT id FROM vouch_drafts WHERE author_id = ?').get(author.id);
  assert.equal(chosen.responses[0].type, 'update');
  assert.ok(flagsOf(lastBody(chosen)) & V2, 'the rating step stays a card');
  assert.deepEqual(controlIds(lastBody(chosen)), [1, 2, 3, 4, 5].map((stars) => `e3:vouch:rate:${draft.id}:${stars}`));
  assert.match(shown(lastBody(chosen)), /Choose a star rating/);
  await run(server.interaction({ kind: 'button', customId: `e3:vouch:rate:${draft.id}:5`, member: author }));
  await run(server.interaction({ kind: 'modal', customId: `e3:vouch:submit:${draft.id}`, member: author,
    fields: { experience: 'Order support', body: 'Quick and friendly help, thank you!', reference: 'ORDER-1' } }));

  const row = db().prepare('SELECT * FROM vouches WHERE author_id = ?').get(author.id);
  assert.equal(row.status, 'pending', 'the private queue holds it for approval');
  const queued = queue.store.get(row.message_id);
  assert.ok(queued.flags.bitfield & V2, 'new reviews are posted as cards');
  assert.deepEqual(queued.embeds, []);
  assert.deepEqual(controlIds(queued), [`e3:vouch:approve:${row.id}`, `e3:vouch:deny:${row.id}`]);
  assert.match(shown(queued), /★★★★★ {2}5\/5 {2}· {2}Review #\d+/);
  assert.match(shown(queued), new RegExp(`Team member\\*\\* · <@${reviewer.id}>`));
  assert.match(shown(queued), /Awaiting staff review/);
  assert.equal(queued.attachments.size, 0, 'no banner unless the server opted in');
  assert.deepEqual(queued.allowedMentions, { parse: [] });

  const click = (member, action, id, message) => run(server.interaction({ kind: 'button', customId: `e3:vouch:${action}:${id}`, member, channel: queue, message }));
  await assert.rejects(click(author, 'approve', row.id, queued), /Only configured staff can review vouches/);

  await click(reviewer, 'approve', row.id, queued);
  const approved = db().prepare('SELECT * FROM vouches WHERE id = ?').get(row.id);
  assert.equal(approved.status, 'approved');
  assert.ok(queued.flags.bitfield & V2, 'the queued card stays a card');
  assert.deepEqual(controlIds(queued), []);
  assert.match(shown(queued), /Published/);
  const published = wall.store.get(approved.published_message_id);
  assert.ok(published && published.flags.bitfield & V2, 'the public copy is a card');
  assert.match(shown(published), /Quick and friendly help/);
  assert.deepEqual(controlIds(published), []);
  await assert.rejects(click(reviewer, 'deny', row.id, queued), /already been processed/);

  // A review 5.x posted as an embed is decided in place and stays an embed.
  const legacy = queue.postAs(server.botId, {
    embeds: [{ title: 'Review #99', description: 'Older review', fields: [{ name: 'REVIEW STATUS', value: 'Awaiting staff review' }] }],
    components: [{ type: 1, components: [{ type: 2, style: 3, custom_id: 'e3:vouch:approve:99', label: 'Approve review' }] }],
  });
  db().prepare(`INSERT INTO vouches (id, guild_id, channel_id, message_id, author_id, target_id, experience, body, status, created_at, rating)
    VALUES (99, ?, ?, ?, ?, ?, 'Support', 'Older review', 'pending', ?, 4)`).run(server.guildId, queue.id, legacy.id, author.id, reviewer.id, Date.now());
  await click(reviewer, 'deny', 99, legacy);
  assert.equal(legacy.flags.bitfield & V2, 0, 'still a classic message');
  assert.equal(legacy.embeds.length, 1);
  assert.deepEqual(controlIds(legacy), []);
  const fields = Object.fromEntries(legacy.embeds[0].fields.map((field) => [field.name, field.value]));
  assert.equal(fields.Status, 'Declined');
  assert.equal(fields['Team member'], `<@${reviewer.id}>`);

  const browse = await run(server.interaction({ kind: 'button', customId: 'e3:vouch:browse', member: author }));
  const body = lastBody(browse);
  assert.ok(body.flags & V2 && body.flags & EPHEMERAL, 'browsing is a private card');
  assert.match(shown(body), /Published reviews \*\*1\*\*/);
  assert.match(shown(body), /Order support/);
});
