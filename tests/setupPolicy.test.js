'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

test('setup preserves role names and colors while using a separate custom role-icon map', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(source, /const ROLE_STYLES = \[\];/);
  assert.match(source, /Keep global role permission bitfields and role hierarchy untouched/);
  assert.match(source, /function detectPaymentRoles[\s\S]*?return \{ ids: \[\], source: 'none'/);
});

test('setup provisions separate ticket categories only after explicit apply', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(source, /ticket\.categories\.\$\{ticketType\}/);
  assert.match(source, /Create only the ticket categories explicitly requested by the owner/);
  assert.match(source, /guild\.channels\.create\([\s\S]*?type: ChannelType\.GuildCategory/);
  assert.match(source, /ticketCategories: ticketCategoryPlan/);
});

test('ticket channels resolve and verify their own category route by request type', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/tickets.js'), 'utf8');
  assert.match(source, /const key = `ticket\.categories\.\$\{category\}`/);
  assert.match(source, /async function ensureTicketCategory/);
  assert.match(source, /const canonical = ticketCategoryName\(category\)/);
  assert.match(source, /isPrivateRoute\(saved\)/);
  assert.match(source, /channel\.setParent\(parent, \{[\s\S]*?lockPermissions: false/);
  assert.match(source, /Discord did not confirm the ticket route and private access/);
});


test('managed panels use branded module banners rather than one repeated logo', () => {
  const source = fs.readFileSync(path.join(root, 'src/panels/definitions.js'), 'utf8');
  assert.match(source, /const BANNERS = \{/);
  assert.match(source, /erebus-banner-\$\{bannerKey\}\.jpg/);
  for (const name of ['media', 'giveaways', 'ideas', 'reviews', 'support', 'applications', 'partnerships', 'member', 'information']) {
    assert.ok(fs.existsSync(path.join(root, 'assets', 'banners', `${name}.jpg`)), `missing ${name} banner`);
  }
});


test('setup plans include administrator and payment role groups used by preview and apply', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(source, /adminRoles: admins,/);
  assert.match(source, /paymentRoles: payment,/);
  assert.match(source, /function normalisePlan\([\s\S]*?adminRoles: normaliseRoleGroup\(input\.adminRoles/);
  assert.match(source, /function planSummary\(input\)[\s\S]*?const plan = normalisePlan\(input\)/);
  assert.match(source, /async function applyPlan\(client, guild, input, \{ runId = null \} = \{\}\)[\s\S]*?const plan = normalisePlan\(input\)/);
});

test('setup apply progress is durably journaled and has a read-only audit command', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  const command = fs.readFileSync(path.join(root, 'src/commands/setup.js'), 'utf8');
  assert.match(source, /function recordSetupEvent\(/);
  assert.match(source, /function createJournaledReport\(/);
  assert.match(source, /function auditRuns\(/);
  assert.match(source, /function auditMessage\(/);
  assert.match(source, /Setup stopped at:/);
  assert.match(source, /\/setup audit/);
  assert.match(command, /setName\('audit'\)/);
  assert.match(command, /setup\.auditMessage\(interaction\.guildId\)/);
});

test('setup preview combines final safety details to stay under Discord container limit', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  const start = source.indexOf('function previewMessages(');
  const end = source.indexOf('\nasync function applyPermissionChanges', start);
  const preview = source.slice(start, end);
  assert.match(preview, /NOT FOUND & SAFETY BOUNDARIES/);
  assert.match(preview, /cards\.map\(\(component\) =>/);
  const command = fs.readFileSync(path.join(root, 'src/commands/setup.js'), 'utf8');
  assert.match(command, /for \(const \[index, payload\] of previewMessages\.entries\(\)\)[\s\S]+await respond\(interaction, payload\)/);
  assert.match(preview, /own ephemeral message/);
  assert.doesNotMatch(preview, /title: 'SAFETY BOUNDARIES'/);
  assert.match(preview, /ui\.actionRow\(ui\.button\(interactions\.cid\('setup', 'apply'/);
});


test('setup uses additive recognised staff roles with an explicit exclusion list', () => {
  // 6.0: name recognition runs once, in the startup conversion (authz.migrateLegacyRoles).
  const permissions = fs.readFileSync(path.join(root, 'src/security/authz.js'), 'utf8');
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  const config = fs.readFileSync(path.join(root, 'src/commands/config.js'), 'utf8');
  assert.match(permissions, /staff\.roles\.excluded/);
  assert.match(permissions, /isRecognizedStaffRole\(role\)/);
  assert.match(setup, /source = locked[\s\S]*?recognized/);
  assert.match(config, /staff\.roles\.excluded/);
  assert.match(config, /isRecognizedStaffRole\(role\)/);
});

test('setup reports obsolete ticket categories and tracks permission baselines', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /setup_managed_categories/);
  assert.match(setup, /reportObsoleteTicketCategories\(guild, plan, report\)/);
  assert.doesNotMatch(setup, /await category\.delete/);
  assert.match(setup, /setup_managed_overwrites/);
  assert.match(setup, /manual edit was preserved/);
});

test('warnings are monochrome and welcome content contains only one user ping', () => {
  const embeds = fs.readFileSync(path.join(root, 'src/services/embeds.js'), 'utf8');
  const components = fs.readFileSync(path.join(root, 'src/services/components.js'), 'utf8');
  const welcome = fs.readFileSync(path.join(root, 'src/systems/welcome.js'), 'utf8');
  // 6.0 replaces monochrome warnings with one defined warning status colour from ui/tokens.js.
  assert.match(embeds, /warning: COLORS\.warning/);
  assert.doesNotMatch(components, /0x[0-9a-f]{6}/i, 'components take colours from the token set');
  // 6.0 welcome card: the mention line is the only ping (the rendered card is
  // checked in simulatedFlows.test.js).
  assert.match(welcome, /description: `<@\$\{member\.id\}>\\n\$\{greeting\(member\)\}`/);
  assert.match(welcome, /title: 'Welcome to EREBUS'/);
  assert.match(welcome, /iconUrl: member\.user\.displayAvatarURL\?\.\(\{ size: 128 \}\)/);
  assert.doesNotMatch(welcome, /addFields|setImage|bannerUrl|welcomeLinks|ActionRowBuilder|ButtonBuilder/);
  assert.match(welcome, /allowedMentions: \{ parse: \[\], users: \[String\(member\.id\)\] \}/);
  const welcomeCommand = fs.readFileSync(path.join(root, 'src/commands/welcome.js'), 'utf8');
  const configCommand = fs.readFileSync(path.join(root, 'src/commands/config.js'), 'utf8');
  assert.doesNotMatch(welcomeCommand.slice(0, welcomeCommand.indexOf('function missingPermissions')), /AttachFiles/);
  assert.doesNotMatch(welcomeCommand, /PRIVATE PREVIEW/);
  assert.match(configCommand, /\['clips', 'ticketTranscripts'\]/);
});

test('setup read-only channels remove conflicting non-staff role write access', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /conflictingRoleOverwriteIds\(guild, channel, \[/);
  assert.match(setup, /PermissionFlagsBits\.SendMessagesInThreads/);
  assert.match(setup, /Read-only role policy failed in #/);
  assert.match(setup, /if \(!item\.sendMessages\)/);
  assert.match(setup, /\['general', \['general', 'community-chat'\], true, 'general'\]/);
  assert.match(setup, /\['party-up', \['party-up', 'looking-for-group', 'lfg'\], true, 'partyUp'\]/);
});

test('setup keeps private staff and payment channels private from role-specific view overrides', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /PermissionFlagsBits\.ViewChannel\], \[\.\.\.staffIds, \.\.\.(?:dedicated|acceptedArchiveRoles), memberId, bot(?:Id|\.id)\]/);
  assert.match(setup, /Private role restriction failed in #/);
  assert.match(setup, /Private payment role restriction failed in #/);
  assert.match(setup, /UseApplicationCommands: false/);
});

test('setup reruns preserve manual permission edits and journal skipped overwrites', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /previous\?\.managed_state && !sameSnapshot\(current, previous\.managed_state\)/);
  assert.match(setup, /return \{ applied: false, reason: 'manual-change' \}/);
  assert.match(setup, /a manual permission edit was preserved/);
  assert.match(setup, /incomplete earlier operation was preserved for manual review/);
  assert.match(setup, /restoreStaleManagedOverwrites\(guild, desired, report/);
});

test('staff access recognizes role names additively while moderation stays a higher permission tier', () => {
  const permissions = fs.readFileSync(path.join(root, 'src/security/authz.js'), 'utf8');
  const policy = fs.readFileSync(path.join(root, 'src/utils/rolePolicy.js'), 'utf8');
  assert.match(permissions, /isRecognizedStaffRole\(role\)/);
  assert.match(permissions, /const TIERS = Object\.freeze\(\{ member: 0, staff: 1, moderator: 2, manager: 3, admin: 4, owner: 5 \}\)/);
  assert.match(permissions, /required === 'moderator' && actor === 'manager'/, 'moderation stays its own lane');
  assert.match(policy, /MODERATOR_ROLE_TOKENS/);
  assert.match(policy, /STAFF_ROLE_EXCLUDE/);
});

test('setup channel permission policy separates public chat from read-only panels and staff access', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /const STAFF_ACCESS = \{[^}]*SendMessages: true[^}]*UseApplicationCommands: true/s);
  assert.match(setup, /const publicAccess = \{[^}]*SendMessages: Boolean\(item\.sendMessages\)[^}]*\}/s);
  assert.match(setup, /UseApplicationCommands: true/);
  assert.match(setup, /CreatePublicThreads: Boolean\(item\.sendMessages\)/);
  assert.match(setup, /CreatePrivateThreads: Boolean\(item\.sendMessages\)/);
  assert.match(setup, /SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false, CreatePrivateThreads: false/);
});


test('setup applies permission policy to configured panel channels even with custom names', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /const bound = panelKey \? channels\[panelKey\] : null/);
  assert.match(setup, /const configuredPrivatePanelIds = new Set\(/);
  assert.match(setup, /\['purchases', \['purchase', 'purchases'/);
  assert.match(setup, /\['tickets', \['tickets', 'open-ticket', 'support-panel', 'ticket-panel'/);
});

test('help and interactive voice controls pass the guild into access checks', () => {
  const help = fs.readFileSync(path.join(root, 'src/commands/help.js'), 'utf8');
  const voice = fs.readFileSync(path.join(root, 'src/systems/tempvoice.js'), 'utf8');
  assert.match(help, /authz\.authorizePolicy\(member, guild, policy\)/);
  assert.match(voice, /authz\.has\(interaction\.member, interaction\.guild, 'moderator'\)/);
});


test('custom and AutoMod staff checks receive guild context for resolved role access', () => {
  const custom = fs.readFileSync(path.join(root, 'src/systems/custom.js'), 'utf8');
  const automod = fs.readFileSync(path.join(root, 'src/systems/automod.js'), 'utf8');
  assert.match(custom, /levelOf\(message\.member, message\.guild\)/);
  assert.match(automod, /function exempt\(member, channelId, cfg, guild = null\)/);
  assert.match(automod, /levelOf\(member, guild \|\| member\.guild\)/);
  assert.match(automod, /exempt\(message\.member, message\.channelId, cfg, message\.guild\)/);
});

test('join automations cannot send a second announcement into the built-in welcome channel', () => {
  const automation = fs.readFileSync(path.join(root, 'src/systems/automation.js'), 'utf8');
  assert.match(automation, /automation\.trigger === 'member\.join'/);
  assert.match(automation, /setting\(guild\.id, 'channels\.welcome', ''\)/);
  assert.match(automation, /destinationId === welcomeChannelId/);
  assert.match(automation, /Skipped duplicate join announcement/);
  assert.match(automation, /continue;/);
});

test('panel cards use one full-width branded banner instead of a square top-right thumbnail', () => {
  const layouts = fs.readFileSync(path.join(root, 'src/ui/layouts.js'), 'utf8');
  const panels = fs.readFileSync(path.join(root, 'src/panels/definitions.js'), 'utf8');
  assert.match(layouts, /const banner = ui\.mediaGallery\(bannerUrl\)/);
  assert.match(layouts, /const icon = banner \? null : ui\.thumbnail\(iconUrl\)/, 'never a thumbnail next to a banner');
  assert.match(panels, /path\.join\(config\.root, 'assets', 'banners'\)/);
});


test('first-run ticket category IDs feed the same run permission reconciliation', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(source, /plan\.ticketCategories\[ticketType\] = \{ id: category\.id, name: category\.name, create: false \}/);
  assert.match(source, /Applying ticket-category permissions/);
  assert.match(source, /function desiredPermissionTargets[\s\S]*?for \(const item of Object\.values\(plan\.ticketCategories/);
});

test('setup creates a private transcript channel and configures only a verified vouch review queue', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(source, /name: 'ticket-transcripts'/);
  assert.match(source, /PermissionFlagsBits\.ViewChannel, PermissionFlagsBits\.SendMessages/);
  assert.match(source, /reviewEveryoneCanView === false && reviewStaffCanView/);
  assert.match(source, /vouch\.approval', false/);
});

test('closed ticket channels are not deleted before the private transcript archive confirms delivery', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/tickets.js'), 'utf8');
  const archiveSend = source.indexOf('archive.send({');
  const channelDelete = source.indexOf('await channel.delete(', archiveSend);
  assert.ok(archiveSend >= 0, 'archive delivery call exists');
  assert.ok(channelDelete > archiveSend, 'channel deletion must follow archive delivery');
  assert.match(source, /const readiness = archiveReadiness\(guild, archive\);\s*if \(!readiness\.ready/);
  assert.match(source, /await abandonClose\(ticket, archiveMessage, retryAt\)/);
});

test('archiving a closed ticket refreshes the transcript panel after the archive send and channel deletion', () => {
  const source = fs.readFileSync(path.join(root, 'src/systems/tickets.js'), 'utf8');
  assert.match(source, /async function refreshTranscriptPanel\(client, guildId\)/);
  const archiveSend = source.indexOf('archiveMessage = await archive.send');
  const channelDelete = source.indexOf('await channel.delete', archiveSend);
  const panelRefresh = source.indexOf('await refreshTranscriptPanel(interaction.client, ticket.guild_id)', channelDelete);
  assert.ok(archiveSend >= 0 && channelDelete > archiveSend && panelRefresh > channelDelete);
});

test('ticket categories are staff-only while individual ticket channels remain private to their opener', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  const tickets = fs.readFileSync(path.join(root, 'src/systems/tickets.js'), 'utf8');
  assert.match(setup, /hide ticket queues from @everyone/);
  assert.match(setup, /hide ticket queues from Member/);
  assert.match(setup, /ViewChannel: false, ReadMessageHistory: false/);
  assert.match(tickets, /id: guild\.roles\.everyone\.id, deny: \[PermissionFlagsBits\.ViewChannel\]/);
  assert.match(tickets, /allow: \[PermissionFlagsBits\.ViewChannel, PermissionFlagsBits\.SendMessages, PermissionFlagsBits\.ReadMessageHistory/);
});

test('setup repairs existing open ticket parent categories without syncing away participant overwrites', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /for \(const preview of plan\.changes\.routeMoves\)/);
  assert.match(setup, /ticketChannel\.parentId \|\| ''\) !== String\(preview\.fromParentId/);
  assert.match(setup, /ticketChannel\.setParent\(target\.id, \{ lockPermissions: false/);
  assert.match(setup, /individual permissions were preserved/);
});

test('duplicate saved ticket category IDs are rejected so ticket types cannot silently share one route', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  const tickets = fs.readFileSync(path.join(root, 'src/systems/tickets.js'), 'utf8');
  assert.match(setup, /const savedRouteUseCount = new Map\(\)/);
  assert.match(setup, /savedRouteUseCount\.get\(String\(savedId\)\) === 1/);
  assert.match(tickets, /const duplicateRoute = savedId && Object\.keys\(LABELS\)\.some/);
});

test('new ticket categories are created private from everyone and Member immediately', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /categoryOverwrites = \[/);
  assert.match(setup, /deny: \[PermissionFlagsBits\.ViewChannel, PermissionFlagsBits\.ReadMessageHistory, \.\.\.categoryClosed\]/);
  assert.match(setup, /staff-only ticket routing queue category/);
});

test('staff role policy grants General and Party Up write access while public info panels stay read-only', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /const staffChannelAccess = direct\.get\(String\(channel\.id\)\)/);
  assert.match(setup, /staffVisibleCategories/);
  assert.match(setup, /Staff can view all channels in \$\{category\.name\}/);
});

test('staff voice-channel chat is enabled without widening unrelated text-channel writes', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  assert.match(setup, /const VOICE_STAFF_ACCESS = staffAccess\.staffPolicy\(true, true\)/);
  const { staffPolicy } = require('../src/services/staffAccess');
  assert.equal(staffPolicy(true, true).SendMessages, true);
  assert.equal(Object.hasOwn(staffPolicy(true, true), 'Connect'), false);
  assert.equal(Object.hasOwn(staffPolicy(true, true), 'Speak'), false);
});

test('all active ticket channels receive role-based staff access, not per-member denies', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  const channelAccess = fs.readFileSync(path.join(root, 'src/services/channelAccess.js'), 'utf8');
  assert.match(setup, /SELECT id, channel_id FROM tickets WHERE guild_id = \? AND status IN \('open','closing'\)/);
  assert.match(setup, /EREBUS access: all trusted staff roles can work in active ticket/);
  assert.match(setup, /staffAccess\.staffPolicy\(true, true\)/);
  assert.doesNotMatch(channelAccess, /applyManagedMemberOverwrite\(/);
});

test('setup grants text-chat permissions in every non-private community voice/stage room', () => {
  const setup = fs.readFileSync(path.join(root, 'src/systems/setup.js'), 'utf8');
  const access = fs.readFileSync(path.join(root, 'src/services/channelAccess.js'), 'utf8');
  assert.match(setup, /access\.channels\.filter\(\(\{ voice \}\) => voice\)/);
  assert.match(setup, /const VOICE_STAFF_ACCESS = staffAccess\.staffPolicy\(true, true\)/);
  assert.match(access, /function isStaffVoiceChannel\(channel\)/);
  assert.match(access, /privateVoiceName/);
});
