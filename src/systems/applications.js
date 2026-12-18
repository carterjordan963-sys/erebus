'use strict';

/**
 * Forms: applications and appeals.
 *
 * Each form is a definition (questions, review destination, which tier
 * decides). Members open a form from the applications panel; the answers go
 * to a private review channel with Approve / Deny buttons. Every step is
 * recorded in application_events. Review buttons keep their 5.x custom IDs
 * (e3:apply:approve:<id>, e3:apply:deny:<id>) so existing review messages
 * keep working.
 *
 * Who decides:
 *   staff application → Staff Manager tier (approval can grant a staff role)
 *   partnership, creator → Staff tier
 *   appeal → Moderator tier
 * A follow-up role with moderation or administration permissions can only
 * be granted by an Administrator, whatever the form says.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { defineModule } = require('../core/manifest');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const interactions = require('../core/interactions');
const settings = require('../core/settings');
const authz = require('../security/authz');
const { UserError } = require('../core/errors');
const { canManageRole } = require('../services/permissions');
const { parse: parseJson } = require('../utils/safeJson');
const text = require('../ui/text');

const mod = defineModule('applications', { description: 'Applications and appeals' });

const FORMS = Object.freeze({
  staff: {
    label: 'Staff application',
    reviewChannel: 'applicationReview',
    reviewTier: 'manager',
    fields: [
      { id: 'about', label: 'Tell us about yourself', answer: 'About them', max: 900 },
      { id: 'experience', label: 'Relevant experience', answer: 'Experience', max: 900 },
      { id: 'why', label: 'Why this role, and why now?', answer: 'Motivation', max: 600 },
    ],
  },
  partnership: {
    label: 'Partnership',
    reviewChannel: 'applicationReview',
    reviewTier: 'staff',
    fields: [
      { id: 'about', label: 'Tell us about yourself', answer: 'About them', max: 900 },
      { id: 'experience', label: 'Your community', answer: 'Community', max: 900 },
      { id: 'why', label: 'What would a partnership look like?', answer: 'Proposal', max: 600 },
    ],
  },
  creator: {
    label: 'Content creator',
    reviewChannel: 'applicationReview',
    reviewTier: 'staff',
    fields: [
      { id: 'about', label: 'Tell us about yourself', answer: 'About them', max: 900 },
      { id: 'experience', label: 'Your channels and audience', answer: 'Channels', max: 900 },
      { id: 'why', label: 'What do you plan to create?', answer: 'Plans', max: 600 },
    ],
  },
  appeal: {
    label: 'Appeal a decision',
    reviewChannel: 'appealReview',
    reviewTier: 'moderator',
    appeal: true,
    fields: [
      { id: 'decision', label: 'Which decision are you appealing?', answer: 'Decision', max: 200, short: true, placeholder: 'A case number such as #42, or what happened and when' },
      { id: 'account', label: 'What happened, in your words?', answer: 'Their account', max: 900 },
      { id: 'why', label: 'Why should staff reconsider?', answer: 'Reason to reconsider', max: 900 },
    ],
  },
});
const LABELS = Object.freeze(Object.fromEntries(Object.entries(FORMS).map(([kind, form]) => [kind, form.label])));
const MAX_PENDING = 2;

function formOf(kind) {
  const form = Object.hasOwn(FORMS, kind) ? FORMS[kind] : null;
  if (!form) throw new UserError('That form is not available. Choose one from the current applications panel.');
  return form;
}

function recordEvent(row, { actorId, type, from = null, to = null, note = null }) {
  db().prepare(`INSERT INTO application_events (guild_id, application_id, actor_id, event_type, from_status, to_status, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(row.guild_id, row.id, actorId, type, from, to, note, Date.now());
}

/** For appeals: find the case the member named, if it is theirs. */
function linkedCase(guildId, userId, answer) {
  const match = /#?\b(\d{1,7})\b/.exec(String(answer || ''));
  if (!match) return null;
  return db().prepare('SELECT case_no, kind, reason, created_at, status FROM cases WHERE guild_id = ? AND case_no = ? AND user_id = ?')
    .get(guildId, Number(match[1]), String(userId)) || null;
}

const STATUS_TEXT = { pending: 'Waiting for review', approved: 'Approved', denied: 'Denied' };

function build(row) {
  const form = FORMS[row.kind];
  const answers = parseJson(row.answers, {});
  const fields = Object.entries(answers).map(([question, answer]) => ({ name: question, value: text.truncate(String(answer), 1024) || '—' }));
  if (form?.appeal) {
    const linked = linkedCase(row.guild_id, row.user_id, answers.Decision);
    if (linked) fields.push({ name: 'Linked case', value: `#${linked.case_no} ${linked.kind} · ${text.relative(linked.created_at)}${linked.status && linked.status !== 'applied' ? ` · ${linked.status}` : ''}\n${text.truncate(linked.reason || 'No reason recorded', 300)}` });
  }
  fields.push({ name: 'From', value: `<@${row.user_id}>`, inline: true });
  fields.push({ name: 'Status', value: STATUS_TEXT[row.status] || row.status, inline: true });
  if (row.reviewed_by) fields.push({ name: 'Decided by', value: `<@${row.reviewed_by}>${row.reviewed_at ? ` ${text.relative(row.reviewed_at)}` : ''}`, inline: true });
  if (row.review_note) fields.push({ name: 'Note', value: text.truncate(row.review_note, 500) });
  return {
    embeds: [embeds.compose({
      kind: 'application',
      section: form?.appeal ? 'Appeals' : 'Applications',
      title: form?.label || row.kind,
      description: `#${row.id} · submitted ${text.relative(row.created_at)} · decided by the ${authz.LABELS[form?.reviewTier || 'staff']} tier or higher`,
      fields,
      footerNote: 'Private review',
    })],
    components: row.status === 'pending'
      ? [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(interactions.cid('apply', 'approve', row.id)).setLabel(form?.appeal ? 'Accept appeal' : 'Approve').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(interactions.cid('apply', 'deny', row.id)).setLabel(form?.appeal ? 'Uphold decision' : 'Deny').setStyle(ButtonStyle.Danger),
      )]
      : [],
  };
}

function applicationModal(kind) {
  const form = formOf(kind);
  const modal = new ModalBuilder().setCustomId(interactions.cid('apply', 'submit', kind)).setTitle(form.label.slice(0, 45));
  for (const field of form.fields) {
    const input = new TextInputBuilder()
      .setCustomId(field.id)
      .setLabel(field.label.slice(0, 45))
      .setStyle(field.short ? TextInputStyle.Short : TextInputStyle.Paragraph)
      .setMaxLength(field.max)
      .setRequired(true);
    if (field.placeholder) input.setPlaceholder(field.placeholder.slice(0, 100));
    modal.addComponents(new ActionRowBuilder().addComponents(input));
  }
  return modal;
}

function reviewChannelId(guildId, kind) {
  const form = formOf(kind);
  return settings.get(guildId, `channels.applicationReview_${kind}`, null)
    || settings.get(guildId, `channels.${form.reviewChannel}`, null)
    || settings.get(guildId, 'channels.applicationReview', null);
}

mod.select('apply', 'choose', async ({ interaction }) => {
  await interaction.showModal(applicationModal(interaction.values[0]));
});

// Panel buttons (for example e3:apply:open:partnership) open their form directly.
mod.button('apply', 'open', async ({ interaction, args }) => {
  await interaction.showModal(applicationModal(args[0]));
});

mod.modal('apply', 'submit', async ({ interaction, args, client }) => {
  const kind = args[0];
  const form = formOf(kind);
  await interaction.deferReply({ ephemeral: true });
  const reviewId = reviewChannelId(interaction.guildId, kind);
  const review = reviewId ? await interaction.guild.channels.fetch(String(reviewId)).catch(() => null) : null;
  if (!review?.isTextBased?.()) {
    return interaction.editReply({ embeds: [embeds.error(`${form.label} submissions are not set up yet. Please ask staff.`, 'Not available yet')] });
  }

  const pending = db().prepare(`SELECT kind FROM applications WHERE guild_id = ? AND user_id = ? AND status = 'pending'`).all(interaction.guildId, interaction.user.id);
  if (pending.length >= MAX_PENDING) {
    return interaction.editReply({ embeds: [embeds.warning('You already have submissions waiting for review. Please wait for a decision first.', 'Already waiting')] });
  }
  if (form.appeal && pending.some((row) => row.kind === 'appeal')) {
    return interaction.editReply({ embeds: [embeds.warning('You already have an appeal waiting for review.', 'Already waiting')] });
  }

  const answers = Object.fromEntries(form.fields.map((field) => [field.answer, interaction.fields.getTextInputValue(field.id)]));
  const now = Date.now();
  const result = db().prepare(`INSERT INTO applications (guild_id, kind, user_id, answers, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)`)
    .run(interaction.guildId, kind, interaction.user.id, JSON.stringify(answers), now);
  const row = db().prepare('SELECT * FROM applications WHERE id = ?').get(result.lastInsertRowid);
  recordEvent(row, { actorId: interaction.user.id, type: 'submitted', to: 'pending' });

  let message;
  try {
    message = await review.send({ ...build(row), allowedMentions: { parse: [] } });
  } catch (error) {
    db().prepare(`UPDATE applications SET status = 'denied', review_note = ? WHERE id = ?`).run('Could not be delivered to the review channel.', row.id);
    recordEvent(row, { actorId: client.user.id, type: 'delivery-failed', from: 'pending', to: 'denied', note: String(error?.message || error).slice(0, 200) });
    return interaction.editReply({ embeds: [embeds.error('Your submission could not reach the review channel, so nothing was saved. Please tell staff.', 'Not delivered')] });
  }
  db().prepare('UPDATE applications SET channel_id = ?, message_id = ? WHERE id = ?').run(review.id, message.id, row.id);

  await interaction.editReply({ embeds: [embeds.success(`Your ${form.label.toLowerCase()} was received (#${row.id}). You will get a direct message when it is decided, if your DMs are open.`, 'Received')] });
});

async function review(interaction, id, status) {
  const row = db().prepare('SELECT * FROM applications WHERE guild_id = ? AND id = ? AND channel_id = ?').get(interaction.guildId, Number(id), interaction.channelId);
  if (!row || String(row.message_id || '') !== String(interaction.message?.id || '')) throw new UserError('That submission is gone, or this is not its review message.');
  const form = FORMS[row.kind] || FORMS.partnership;
  authz.requireTier(interaction.member, interaction.guild, form.reviewTier, `${form.appeal ? 'Appeal' : form.label} decisions need the ${authz.LABELS[form.reviewTier]} tier or higher.`);
  if (row.status !== 'pending') throw new UserError('That submission was already decided.');

  let roleId = null;
  let role = null;
  if (status === 'approved' && !form.appeal) {
    roleId = settings.get(interaction.guildId, `application.role.${row.kind}`, null);
    if (roleId) {
      role = interaction.guild.roles.cache.get(String(roleId)) || await interaction.guild.roles.fetch(String(roleId)).catch(() => null);
      const dangerous = role && require('./security').dangerousPermissionsOf(role).length > 0;
      if (dangerous) authz.requireTier(interaction.member, interaction.guild, 'admin', `Approving this grants <@&${role.id}>, which has moderation or administration permissions, so it needs the Administrator tier.`);
    }
  }

  const now = Date.now();
  const claimed = db().prepare(`UPDATE applications SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'`)
    .run(status, interaction.user.id, now, row.id).changes;
  if (claimed !== 1) throw new UserError('Someone else decided this submission a moment ago.');

  let outcome = '';
  if (status === 'approved' && roleId) {
    if (!role || !canManageRole(interaction.guild, role.id)) {
      outcome = 'The follow-up role could not be given: check the role setting and that EREBUS’s role is above it.';
    } else {
      const member = await interaction.guild.members.fetch(String(row.user_id)).catch(() => null);
      if (!member) outcome = 'They are no longer in the server, so no role was given.';
      else {
        try {
          await member.roles.add(role, `EREBUS ${form.label.toLowerCase()} #${row.id} approved by ${interaction.user.id}`);
          outcome = `<@&${role.id}> was given.`;
        } catch {
          outcome = 'Approval was recorded, but Discord refused the follow-up role. Check EREBUS’s role position.';
        }
      }
    }
  }
  if (outcome) db().prepare('UPDATE applications SET review_note = ? WHERE id = ?').run(outcome, row.id);
  recordEvent(row, { actorId: interaction.user.id, type: status, from: 'pending', to: status, note: outcome || null });

  await interaction.update(build({ ...row, status, reviewed_by: interaction.user.id, reviewed_at: now, review_note: outcome || null })).catch(() => {});

  const applicant = await interaction.client.users.fetch(row.user_id).catch(() => null);
  const message = form.appeal
    ? (status === 'approved'
      ? embeds.success('Your appeal was accepted. Staff will reverse or adjust the decision and may contact you.', 'Appeal accepted')
      : embeds.warning('Your appeal was reviewed and the original decision stands.', 'Appeal reviewed'))
    : (status === 'approved'
      ? embeds.success(`Your ${form.label.toLowerCase()} was approved. Staff will be in touch about the next step.`, 'Approved')
      : embeds.warning(`Your ${form.label.toLowerCase()} was not accepted this time. You are welcome to apply again later.`, 'Decision'));
  const delivered = await applicant?.send({ embeds: [message] }).then(() => true).catch(() => false);
  if (!delivered) {
    await interaction.followUp({ embeds: [embeds.info({ title: 'Decision saved', description: 'They could not be notified by direct message (their DMs are closed). Tell them another way if needed.' })], ephemeral: true }).catch(() => {});
  }
}

mod.button('apply', 'approve', ({ interaction, args }) => review(interaction, Number(args[0]), 'approved'));
mod.button('apply', 'deny', ({ interaction, args }) => review(interaction, Number(args[0]), 'denied'));

function pending(guildId) {
  return db().prepare(`SELECT * FROM applications WHERE guild_id = ? AND status = 'pending' ORDER BY id ASC`).all(guildId);
}

function history(applicationId) {
  return db().prepare('SELECT * FROM application_events WHERE application_id = ? ORDER BY id').all(Number(applicationId));
}

module.exports = { FORMS, LABELS, build, pending, history, applicationModal, reviewChannelId, linkedCase, manifest: mod.manifest };
