'use strict';

const { defineModule } = require('../core/manifest');
const mod = defineModule('vouches');

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');
const {
  ModalBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  TextInputBuilder,
  TextInputStyle,
  AttachmentBuilder,
} = require('discord.js');
const { db } = require('../db/connection');
const embeds = require('../services/embeds');
const ui = require('../services/components');
const layouts = require('../ui/layouts');
const text = require('../ui/text');
const presentation = require('../ui/presentation');
const interactions = require('../core/interactions');
const { setting, staffRoles, requireLevel, UserError } = require('../services/permissions');
const audit = require('../services/audit');
const rating = require('../services/ratings');
const logger = require('../core/logger');
const submissionPrompts = require('../services/submissionPrompts');

const DRAFT_TTL = 20 * 60 * 1000;
const REVIEW_BANNER_PATH = path.join(config.root, 'assets', 'banners', 'reviews.jpg');
const REVIEW_BANNER_NAME = 'erebus-review-banner.jpg';

async function refreshVouchesPanel(client, guildId) {
  try {
    const state = await require('../services/panels').syncOne(client, guildId, 'vouches', { force: true, repair: true });
    if (!['updated', 'ok', 'created'].includes(state)) {
      logger.warn(`Vouch panel refresh did not complete for ${guildId}: ${state}`);
    }
  } catch (error) {
    logger.warn(`Vouch panel refresh failed for ${guildId}`, error);
  }
}

function stars(value) {
  return rating.stars(value);
}

function statusLabel(status) {
  return status === 'approved' ? 'Published' : status === 'denied' ? 'Declined' : 'Awaiting staff review';
}

function reviewControls(row) {
  if (row.status !== 'pending') return [];
  return [{
    type: 1,
    components: [
      { type: 2, style: 3, custom_id: interactions.cid('vouch', 'approve', row.id), label: 'Approve review' },
      { type: 2, style: 4, custom_id: interactions.cid('vouch', 'deny', row.id), label: 'Decline' },
    ],
  }];
}

function reviewTitle(row) {
  return rating.validRating(row.rating) !== null
    ? `${stars(row.rating)}  ${Number(row.rating)}/5  ·  Review #${row.id}`
    : `Community review #${row.id}`;
}

/**
 * A posted review. New posts are 6.0 cards. `format: 'classic'` is only for
 * editing a review that 5.x posted as an embed: it is decided on in place and
 * keeps its embed layout (with the banner it was posted with), so an old
 * message is never switched to another format by an edit. `edit: true`
 * replaces the card's attachments, so a banner is either uploaded again or,
 * if the server turned banners off since, removed.
 */
function build(row, { format = 'card', edit = false } = {}) {
  return format === 'classic' ? buildClassic(row) : buildCard(row, { edit });
}

function buildCard(row, { edit = false } = {}) {
  // Banners are opt-in, as on panels (`design.banners`).
  const banner = setting(row.guild_id, 'design.banners', false) === true && fs.existsSync(REVIEW_BANNER_PATH)
    ? new AttachmentBuilder(REVIEW_BANNER_PATH, { name: REVIEW_BANNER_NAME })
    : null;
  const details = text.facts([
    ['Team member', `<@${row.target_id}>`],
    ['Submitted by', `<@${row.author_id}>`],
    ['Service', text.escape(text.truncate(row.experience || 'Community feedback', 200))],
    ['Status', statusLabel(row.status)],
    ['Reference', row.reference ? text.escape(text.truncate(row.reference, 300)) : null],
  ]);
  const container = layouts.card({
    eyebrow: 'Verified community feedback',
    title: reviewTitle(row),
    // The review is shown as the member wrote it, as in 5.x; mentions never ping.
    description: String(row.body || '').slice(0, 1000),
    sections: [{ body: details }],
    controls: reviewControls(row),
    footer: `Submitted ${text.timestamp(Number(row.created_at) || Date.now())}`,
    tone: row.status === 'approved' ? 'brand' : row.status === 'denied' ? 'danger' : 'neutral',
    iconUrl: config.iconUrl || '',
    bannerUrl: banner ? `attachment://${REVIEW_BANNER_NAME}` : '',
  });
  const payload = ui.message([container], { files: banner ? [banner] : [], allowedMentions: { parse: [] } });
  if (edit) payload.attachments = [];
  return payload;
}

function buildClassic(row) {
  const embed = new EmbedBuilder()
    .setColor(row.status === 'approved' ? embeds.PALETTE.bone : row.status === 'denied' ? embeds.PALETTE.red : embeds.PALETTE.silver)
    .setTitle(reviewTitle(row))
    .setDescription(String(row.body || '').slice(0, 4000))
    .addFields(
      { name: 'Team member', value: `<@${row.target_id}>`, inline: true },
      { name: 'Submitted by', value: `<@${row.author_id}>`, inline: true },
      { name: 'Service', value: String(row.experience || 'Community feedback').slice(0, 1024), inline: true },
      { name: 'Status', value: statusLabel(row.status), inline: true },
    )
    .setFooter({ text: `EREBUS · Verified community feedback · #${row.id}` })
    .setTimestamp(new Date(Number(row.created_at) || Date.now()));
  if (row.reference) embed.addFields({ name: 'Reference', value: String(row.reference).slice(0, 1024), inline: false });
  embed.setAuthor({ name: 'EREBUS · Customer experience', ...(config.iconUrl ? { iconURL: config.iconUrl } : {}) });
  const files = [];
  if (fs.existsSync(REVIEW_BANNER_PATH)) {
    embed.setImage(`attachment://${REVIEW_BANNER_NAME}`);
    files.push(new AttachmentBuilder(REVIEW_BANNER_PATH, { name: REVIEW_BANNER_NAME }));
  }
  return { embeds: [embed], components: reviewControls(row), files, allowedMentions: { parse: [] } };
}

function privateCard(title, description, controls = [], footer = 'Your response is private') {
  const embed = embeds.compose({
    kind: 'submission',
    section: 'Community reputation',
    title: String(title).slice(0, 256),
    description: String(description).slice(0, 3500),
    footerNote: String(footer).slice(0, 200),
  });
  // Every private step is built the same way, so the router's presentation
  // layer shows each one as the same kind of card and an update never mixes
  // Components V2 with a classic payload.
  return { embeds: [embed], components: controls, ephemeral: true, allowedMentions: { parse: [] } };
}

function isEligibleVouchTarget(member, guild) {
  if (!member || member.user?.bot) return false;
  if (String(member.id) === String(guild?.ownerId || '')) return true;
  if (member.permissions?.has?.('Administrator')) return true;
  const trusted = new Set(staffRoles(guild.id, guild).map(String));
  return Boolean(member.roles?.cache?.some?.((role) => trusted.has(String(role.id))));
}

function isPrivateReviewChannel(channel, guild) {
  if (!channel?.isTextBased?.() || !guild) return false;
  const everyoneCanView = channel.permissionsFor(guild.roles.everyone)?.has('ViewChannel');
  if (everyoneCanView !== false) return false;
  return staffRoles(guild.id, guild).some((roleId) => {
    const role = guild.roles.cache.get(String(roleId));
    return role && channel.permissionsFor(role)?.has('ViewChannel');
  });
}

function ratingPrompt(targetName, draftId) {
  const buttons = [1, 2, 3, 4, 5].map((value) => ui.button(
    interactions.cid('vouch', 'rate', draftId, value),
    `${'★'.repeat(value)}  ${value}/5`,
    2,
  ));
  const prompt = privateCard(
    `Reviewing ${String(targetName || 'team member').slice(0, 80)}`,
    'Choose your rating below. The five star buttons are required before the review form opens.',
    [ui.actionRow(buttons)],
    'CHOOSE A STAR RATING',
  );
  delete prompt.ephemeral; // interaction.update keeps the source response private
  return prompt;
}

function loadDraft(id) {
  db().prepare('DELETE FROM vouch_drafts WHERE expires_at < ?').run(Date.now());
  const draft = db().prepare('SELECT * FROM vouch_drafts WHERE id = ?').get(String(id));
  if (!draft) throw new UserError('This review session expired. Start again from the vouch panel.');
  return draft;
}

function buildReviewModal(draftId) {
  const experience = new TextInputBuilder()
    .setCustomId('experience')
    .setLabel('What was the service?')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('e.g. Order support')
    .setMaxLength(80)
    .setRequired(true);
  const body = new TextInputBuilder()
    .setCustomId('body')
    .setLabel('Tell us how it went')
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder('Share what went well or what could be improved...')
    .setMinLength(8)
    .setMaxLength(700)
    .setRequired(true);
  const reference = new TextInputBuilder()
    .setCustomId('reference')
    .setLabel('Order or reference (optional)')
    .setStyle(TextInputStyle.Short)
    .setPlaceholder('A public order reference — never post payment details')
    .setMaxLength(200)
    .setRequired(false);
  return new ModalBuilder()
    .setCustomId(interactions.cid('vouch', 'submit', draftId))
    .setTitle('Write your EREBUS review')
    .addComponents(
      new ActionRowBuilder().addComponents(experience),
      new ActionRowBuilder().addComponents(body),
      new ActionRowBuilder().addComponents(reference),
    );
}

mod.button('vouch', 'open', async ({ interaction }) => {
  if (!interaction.guild) throw new UserError('Vouches can only be submitted inside the server.');
  await interaction.reply(privateCard(
    'Who made your experience better?',
    'Choose the team member you are reviewing. No IDs or manual mentions are needed.',
    [ui.actionRow(ui.userSelect(interactions.cid('vouch', 'target'), 'Select the team member'))],
    'SELECT A TEAM MEMBER',
  ));
});

mod.select('vouch', 'target', async ({ interaction }) => {
  const targetId = interaction.values?.[0];
  if (!targetId) throw new UserError('Choose a team member to continue.');
  if (targetId === interaction.user.id) throw new UserError('You cannot leave a vouch for yourself.');
  const target = await interaction.guild.members.fetch(targetId).catch(() => null);
  if (!target || target.user.bot) throw new UserError('Choose a current human member of this server.');

  if (!isEligibleVouchTarget(target, interaction.guild)) {
    throw new UserError('Choose someone who has a configured Staff, Support, Moderator or Administrator role. Run `/setup all` or choose trusted roles in `/control` first.');
  }

  const draftId = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  const now = Date.now();
  db().prepare(
    `INSERT INTO vouch_drafts (id, guild_id, author_id, target_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(draftId, interaction.guild.id, interaction.user.id, target.id, now, now + DRAFT_TTL);

  // Update the selected user menu in one acknowledgement. The same
  // interaction must not be deferred and then updated a second time.
  await interaction.update(ratingPrompt(target.displayName, draftId));
});

mod.button('vouch', 'rate', async ({ interaction, args }) => {
  const draft = loadDraft(args[0]);
  if (draft.guild_id !== interaction.guildId || draft.author_id !== interaction.user.id) {
    throw new UserError('This review form belongs to another member. Start your own from the vouch panel.');
  }
  const rating = Number(args[1]);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new UserError('Choose a rating from one to five stars.');
  db().prepare('UPDATE vouch_drafts SET rating = ? WHERE id = ?').run(rating, draft.id);
  await interaction.showModal(buildReviewModal(draft.id));
});

mod.modal('vouch', 'submit', async ({ interaction }) => {
  await interaction.deferReply({ ephemeral: true });
  const draft = loadDraft(interactions.parse(interaction.customId).args[0]);
  if (draft.guild_id !== interaction.guildId || draft.author_id !== interaction.user.id) {
    throw new UserError('This review form belongs to another member. Start your own from the vouch panel.');
  }
  if (!draft.rating) throw new UserError('Choose a star rating before submitting your review.');

  const experience = interaction.fields.getTextInputValue('experience').trim();
  const body = interaction.fields.getTextInputValue('body').trim();
  const reference = interaction.fields.getTextInputValue('reference')?.trim() || null;
  if (!experience || body.length < 8) throw new UserError('Add the service type and a little detail about your experience.');

  const target = await interaction.guild.members.fetch(String(draft.target_id)).catch(() => null);
  if (!isEligibleVouchTarget(target, interaction.guild)) {
    throw new UserError('That team member is no longer eligible for vouches. Start again and choose a current staff member.');
  }

  const reviewChannelId = setting(interaction.guild.id, 'channels.vouchReview', null);
  const publicChannelId = setting(interaction.guild.id, 'channels.vouches', null);
  const reviewChannel = reviewChannelId
    ? await interaction.guild.channels.fetch(String(reviewChannelId)).catch(() => null)
    : null;
  // A queue is used only when its channel still exists and is provably private
  // to at least one trusted staff role. Stale or public queue settings fall
  // back to the public vouches destination rather than trapping submissions.
  const privateQueueReady = Boolean(reviewChannel?.isTextBased?.() && isPrivateReviewChannel(reviewChannel, interaction.guild));
  const requiresApproval = privateQueueReady && setting(interaction.guild.id, 'vouch.approval', true) !== false;
  const channel = requiresApproval
    ? reviewChannel
    : (publicChannelId ? await interaction.guild.channels.fetch(String(publicChannelId)).catch(() => null) : null);
  if (!channel?.isTextBased?.()) {
    throw new UserError('The public vouches channel is missing or unavailable. Set Channels → vouches in `/control`, then try again.');
  }

  const status = requiresApproval ? 'pending' : 'approved';
  const result = db().prepare(
    `INSERT INTO vouches (guild_id, channel_id, author_id, target_id, experience, body, reference, status, rating, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    interaction.guild.id,
    channel.id,
    interaction.user.id,
    draft.target_id,
    experience,
    body,
    reference,
    status,
    draft.rating,
    Date.now(),
  );
  const row = db().prepare('SELECT * FROM vouches WHERE id = ?').get(result.lastInsertRowid);

  let message;
  try {
    message = await channel.send(build(row));
  } catch (error) {
    db().prepare('DELETE FROM vouches WHERE id = ?').run(row.id);
    throw error;
  }
  db().prepare('UPDATE vouches SET message_id = ?, published_channel_id = ?, published_message_id = ? WHERE id = ?')
    .run(message.id, status === 'approved' ? channel.id : null, status === 'approved' ? message.id : null, row.id);
  db().prepare('DELETE FROM vouch_drafts WHERE id = ?').run(draft.id);

  // Keep a fresh public entry point available even while this review waits in
  // the private staff queue. When staff later publish it, the approval path
  // posts another box below the newly public review so the latest post remains
  // immediately followed by the next-submit action.
  const publicPromptChannel = String(channel.id) === String(publicChannelId)
    ? channel
    : (publicChannelId ? await interaction.guild.channels.fetch(String(publicChannelId)).catch(() => null) : null);
  if (publicPromptChannel?.isTextBased?.()) {
    await submissionPrompts.postPrompt(publicPromptChannel, 'vouches');
  }

  await audit.emit(interaction.client, {
    guildId: interaction.guild.id,
    kind: 'vouch',
    actorId: interaction.user.id,
    targetId: draft.target_id,
    channelId: channel.id,
    detail: { vouchId: row.id, rating: draft.rating, status },
    embed: embeds.log({
      title: 'Customer review submitted',
      fields: [
        { name: 'Rating', value: `${stars(draft.rating)} (${draft.rating}/5)`, inline: true },
        { name: 'Member', value: `<@${draft.target_id}>`, inline: true },
        { name: 'Review', value: `#${row.id}`, inline: true },
      ],
    }),
  }).catch(() => {});

  await interaction.editReply({ embeds: [embeds.success(
    requiresApproval ? 'Your review has been sent to the team for approval. Once approved, it will appear in the vouches channel.' : 'Your review is now published. Thank you for taking the time to share your experience.',
    'Review received',
  )] });
  if (status === 'approved') await refreshVouchesPanel(interaction.client, interaction.guild.id);
});

mod.button('vouch', 'browse', async ({ interaction }) => {
  const rows = db().prepare(`SELECT * FROM vouches WHERE guild_id = ? AND status = 'approved' ORDER BY id DESC LIMIT 8`).all(interaction.guildId);
  const total = db().prepare(`SELECT COUNT(*) AS n FROM vouches WHERE guild_id = ? AND status = 'approved'`).get(interaction.guildId).n;
  const aggregate = db().prepare(`SELECT COUNT(*) AS count, AVG(rating) AS average FROM vouches WHERE guild_id = ? AND status = 'approved' AND rating BETWEEN 1 AND 5`).get(interaction.guildId);
  const list = rows.map((row) => {
    const score = rating.validRating(row.rating) === null ? 'Legacy review' : `${stars(row.rating)}  ${row.rating}/5`;
    const body = String(row.body || '');
    return `**${score} · ${text.escape(text.truncate(row.experience, 80))}**\n${body.slice(0, 220)}${body.length > 220 ? '…' : ''}\n-# Review #${row.id} · team member <@${row.target_id}>`;
  }).join('\n\n');
  await interaction.reply(ui.message([layouts.card({
    eyebrow: 'Verified community feedback',
    title: 'Community vouches',
    description: layouts.stats([
      ['Published reviews', total],
      ['Average rating', aggregate.count ? `${Number(aggregate.average).toFixed(2)} / 5` : 'not rated yet'],
    ]),
    sections: [{ body: list || 'No approved reviews have been published yet.' }],
    footer: total > rows.length ? `Showing the latest ${rows.length}.` : '',
    iconUrl: config.iconUrl || '',
  })], { ephemeral: true }));
});

async function review(interaction, id, status) {
  requireLevel(interaction.member, 'staff', 'Only configured staff can review vouches.', interaction.guild);
  const row = db().prepare('SELECT * FROM vouches WHERE id = ? AND guild_id = ?').get(Number(id), interaction.guildId);
  if (!row || row.status !== 'pending') throw new UserError('That review has already been processed or does not belong to this server.');

  let publicChannel = null;
  const publishSeparately = status === 'approved' && String(row.channel_id) !== String(setting(interaction.guildId, 'channels.vouches', ''));
  if (status === 'approved') {
    const publicChannelId = setting(interaction.guildId, 'channels.vouches', null);
    if (!publicChannelId) throw new UserError('A public vouches channel is not configured. Set `/control → Channels → vouches` before approving reviews.');
    publicChannel = await interaction.guild.channels.fetch(String(publicChannelId)).catch(() => null);
    if (!publicChannel?.isTextBased?.()) throw new UserError('The configured public vouches channel is unavailable. No review status was changed.');
  }

  const changed = db().prepare("UPDATE vouches SET status = ? WHERE id = ? AND guild_id = ? AND status = 'pending'")
    .run(status, row.id, interaction.guildId);
  if (!changed.changes) throw new UserError('Another moderator already reviewed this vouch.');
  await interaction.deferUpdate();

  let publishedMessage = null;
  if (status === 'approved' && publishSeparately) {
    try {
      publishedMessage = await publicChannel.send(build({ ...row, status: 'approved' }));
    } catch (error) {
      db().prepare("UPDATE vouches SET status = 'pending' WHERE id = ? AND status = 'approved'").run(row.id);
      await interaction.followUp({ embeds: [embeds.error('The public review could not be delivered. It remains pending, and no approval was completed. Check my Send Messages and Attach Files permissions in the public vouches channel.')], ephemeral: true });
      return;
    }
    db().prepare('UPDATE vouches SET published_channel_id = ?, published_message_id = ? WHERE id = ?')
      .run(publicChannel.id, publishedMessage.id, row.id);
  } else if (status === 'approved') {
    db().prepare('UPDATE vouches SET published_channel_id = ?, published_message_id = ? WHERE id = ?')
      .run(publicChannel.id, row.message_id, row.id);
  }

  const updated = { ...row, status };
  // The queued review is edited in place: a 6.0 card stays a card, an
  // embed that 5.x posted stays an embed.
  const format = presentation.sourceKind(interaction) === 'v2' ? 'card' : 'classic';
  await interaction.editReply(build(updated, { format, edit: true }));
  if (status === 'approved' && publicChannel) {
    await submissionPrompts.postPrompt(publicChannel, 'vouches');
  }
  audit.record({
    guildId: interaction.guildId,
    kind: `vouch.${status}`,
    actorId: interaction.user.id,
    targetId: row.target_id,
    channelId: status === 'approved' ? publicChannel?.id || row.channel_id : row.channel_id,
    detail: { vouchId: row.id, rating: row.rating, publishedSeparately: Boolean(publishedMessage) },
  });
  if (status === 'approved') await refreshVouchesPanel(interaction.client, interaction.guildId);
}

mod.button('vouch', 'approve', async ({ interaction, args }) => review(interaction, Number(args[0]), 'approved'));
mod.button('vouch', 'deny', async ({ interaction, args }) => review(interaction, Number(args[0]), 'denied'));

function forMember(guildId, userId) {
  return db()
    .prepare(`SELECT * FROM vouches WHERE guild_id = ? AND target_id = ? AND status = 'approved' ORDER BY id DESC`)
    .all(guildId, userId);
}

module.exports = { build, forMember, stars, isEligibleVouchTarget, isPrivateReviewChannel, ratingPrompt, privateCard, refreshVouchesPanel };

module.exports.manifest = mod.manifest;
