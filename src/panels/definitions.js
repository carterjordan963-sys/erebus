'use strict';

/**
 * Managed panel definitions (6.0 design).
 *
 * Each panel is written for its purpose instead of one generic template:
 * a short intro that says what the panel is for, live numbers where they help
 * a decision, the next step as the primary control, and safety notes only
 * where money or private data is involved. Headings are sentence case;
 * banners are opt-in per server (`design.banners`).
 *
 * Component ids are unchanged from 5.x so controls on existing messages keep
 * routing to the same handlers.
 */
const fs = require('node:fs');
const path = require('node:path');
const { AttachmentBuilder } = require('discord.js');
const config = require('../config');
const ui = require('../ui/components');
const layouts = require('../ui/layouts');
const text = require('../ui/text');
const { cid } = require('../core/interactions');

const BANNER_DIR = path.join(config.root, 'assets', 'banners');
const DEFINITION_VERSION = 18;

const TICKET_CATEGORIES = [
  { label: 'General support', value: 'general', description: 'Questions about the server or how something works' },
  { label: 'Purchase support', value: 'purchase', description: 'Something you bought needs attention' },
  { label: 'Order issue', value: 'order', description: 'A missing, wrong or delayed order' },
  { label: 'Payment question', value: 'payment', description: 'A charge, invoice or payment method' },
  { label: 'Report a member', value: 'report', description: 'Send a private report to the team' },
  { label: 'Partnership', value: 'partnership', description: 'Discuss a community partnership' },
  { label: 'Something else', value: 'other', description: 'Anything that does not fit above' },
];

const APPLICATION_TYPES = [
  { label: 'Staff application', value: 'staff', description: 'Apply to help moderate and support the server' },
  { label: 'Partnership application', value: 'partnership', description: 'Propose a partnership with this community' },
  { label: 'Content creator', value: 'creator', description: 'Share your creator profile and plans' },
  { label: 'Appeal a decision', value: 'appeal', description: 'Ask moderators to review a warning, timeout or other action' },
];

const DEFAULT_RULES = [
  'Treat every member with respect. Harassment, hate speech and targeted abuse are not allowed.',
  'Keep conversations appropriate for the channel and community.',
  'Do not spam, flood chats, abuse mentions or disrupt events.',
  'No advertising, unsolicited promotion or scam links without staff approval.',
  'Respect privacy. Never post personal information, passwords or payment credentials.',
  'Follow Discord’s Terms of Service and Community Guidelines.',
  'Follow reasonable staff instructions and use the correct support channels.',
  'Use tickets for private issues and keep disputes respectful.',
];

const PURCHASE_STATES = {
  available: { label: 'Available', description: 'Purchase options are currently open.' },
  temporarily_down: { label: 'Temporarily down', description: 'Purchases are temporarily unavailable. Please check back later.' },
  maintenance: { label: 'Maintenance', description: 'The purchase system is undergoing maintenance.' },
  coming_soon: { label: 'Coming soon', description: 'Purchase options are being prepared.' },
  sold_out: { label: 'Sold out', description: 'Current availability has been exhausted.' },
};

const BANNERS = {
  support: 'support', applications: 'applications', partnerships: 'partnerships', rules: 'information',
  purchase: 'partnerships', vouches: 'reviews', clips: 'media', giveaways: 'giveaways', suggestions: 'ideas',
  ticketTranscripts: 'support', staff: 'member',
};

function formatRules(value) {
  const raw = String(value || '').trim();
  if (!raw) return DEFAULT_RULES.map((rule, index) => `**${index + 1}.** ${rule}`).join('\n');
  // Custom rules keep their own wording; legacy bullets become numbers so
  // members can cite "rule 4".
  let n = 0;
  return raw.split('\n').map((line) => {
    const stripped = line.replace(/^\s*(?:[•*-]|\d{1,2}[.)]|[ivx]+[.)])\s+/i, '');
    return stripped !== line || /^\s*[•*-]/.test(line) ? `**${++n}.** ${stripped}` : line;
  }).join('\n');
}

/** Assemble a panel message. Banners only when the server opted in. */
function panelMessage({ key, guildId, setting, section, title, intro, statsLine, sections = [], controls = [], tone = 'brand', footer }) {
  const files = [];
  let bannerUrl = '';
  const bannerKey = BANNERS[key];
  if (bannerKey && setting(guildId, 'design.banners', false) === true) {
    const file = path.join(BANNER_DIR, `${bannerKey}.jpg`);
    if (fs.existsSync(file)) {
      const name = `erebus-banner-${bannerKey}.jpg`;
      files.push(new AttachmentBuilder(file, { name }));
      bannerUrl = `attachment://${name}`;
    }
  }
  const body = [...(statsLine ? [{ body: statsLine }] : []), ...sections];
  return ui.message([layouts.card({ eyebrow: section, title, description: intro, sections: body, controls, tone, bannerUrl, footer })], { files });
}

function countOf(row, key = 'n') {
  return Number(row?.[key]) || 0;
}

const definitions = {
  rules: {
    key: 'rules',
    version: DEFINITION_VERSION,
    section: 'Server rules',
    privacy: 'public',
    build({ guildId, setting }) {
      return panelMessage({
        key: 'rules', guildId, setting,
        section: 'Server rules',
        title: 'Community rules',
        intro: 'These rules apply everywhere in the server, including tickets, voice and DMs about server matters. Staff use them when they make a decision.',
        sections: [{ body: formatRules(setting(guildId, 'rules.text', null)) }],
        footer: 'Breaking a rule can lead to a warning, timeout or ban depending on severity.',
        tone: 'brand',
      });
    },
  },

  purchase: {
    key: 'purchase',
    version: DEFINITION_VERSION,
    section: 'Store',
    privacy: 'public',
    build({ guildId, setting }) {
      const stateKey = String(setting(guildId, 'purchase.status', 'temporarily_down'));
      const state = PURCHASE_STATES[stateKey] || PURCHASE_STATES.temporarily_down;
      const statusMessage = text.truncate(setting(guildId, 'purchase.status_message', '') || state.description, 600);
      const description = text.truncate(setting(guildId, 'purchase.description', 'Browse official listings, check availability and request an order through a private ticket.'), 600);
      const url = String(setting(guildId, 'purchase.url', '') || '').trim();
      const policy = text.truncate(setting(guildId, 'purchase.policy_text', '') || '', 500);
      const store = require('../systems/storefront').summary(guildId);
      const open = stateKey === 'available';
      return panelMessage({
        key: 'purchase', guildId, setting,
        section: 'Store',
        title: open ? 'Store is open' : `Store: ${state.label.toLowerCase()}`,
        intro: description,
        statsLine: layouts.stats([['Status', state.label], ['Listings', store.activeProducts], ...(store.lowStockProducts ? [['Low stock', store.lowStockProducts]] : [])]),
        sections: [
          { title: 'Right now', body: statusMessage },
          { title: 'How ordering works', body: 'Pick a product to see its price and stock, then request it. Your order opens in a private ticket with the team.' },
          ...(policy ? [{ title: 'Fulfilment and refunds', body: policy }] : []),
          { title: 'Stay safe', body: 'Pay only through the instructions in your private order ticket. Staff never ask for card numbers, passwords or security codes.' },
        ],
        controls: [ui.actionRow(
          ui.button(cid('store', 'browse'), open ? 'Browse products' : 'Store closed', open ? 3 : 2, { disabled: !open }),
          ...(open && /^https:\/\//i.test(url) ? [ui.linkButton(url, 'Website')] : []),
        )],
        tone: open ? 'success' : 'muted',
      });
    },
  },

  clips: {
    key: 'clips',
    version: DEFINITION_VERSION,
    section: 'Clips',
    privacy: 'public',
    build({ guildId, setting }) {
      const stats = require('../systems/clips').stats(guildId);
      return panelMessage({
        key: 'clips', guildId, setting,
        section: 'Clips',
        title: 'Share a clip',
        intro: 'Post your best moments. Submissions appear in this channel with your caption.',
        statsLine: layouts.stats([['Published', stats.total], ['This week', stats.week]]),
        sections: [
          { title: 'What to upload', body: 'MP4, MOV, WebM or M4V, up to 25 MB. Add a short caption or the game name. Only share footage you have the right to post, and leave out personal information.' },
        ],
        controls: [ui.actionRow(ui.button(cid('clip', 'open'), 'Submit a clip', 1))],
        tone: 'neutral',
      });
    },
  },

  giveaways: {
    key: 'giveaways',
    version: DEFINITION_VERSION,
    section: 'Giveaways',
    privacy: 'public',
    build({ guildId, setting }) {
      const live = require('../systems/giveaways').active(guildId);
      const next = live[0];
      return panelMessage({
        key: 'giveaways', guildId, setting,
        section: 'Giveaways',
        title: live.length ? `${text.plural(live.length, 'giveaway')} running` : 'No giveaways running',
        intro: 'Every draw is posted in this channel with its prize, closing time and entry button.',
        sections: [
          next ? { title: 'Closing next', body: `${text.escape(next.prize)} ${text.relative(next.ends_at)}` } : { body: 'Check back soon — new draws are announced here.' },
          { title: 'Fair entry', body: 'One entry per account. Winners are drawn at random from eligible entries when the draw closes, and can be re-drawn by staff if a winner is ineligible.' },
        ],
        tone: 'highlight',
      });
    },
  },

  suggestions: {
    key: 'suggestions',
    version: DEFINITION_VERSION,
    section: 'Suggestions',
    privacy: 'public',
    build({ guildId, setting }) {
      const totals = require('../db/connection').db().prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status IN ('pending','review') THEN 1 ELSE 0 END) AS active,
        SUM(CASE WHEN status = 'implemented' THEN 1 ELSE 0 END) AS implemented FROM suggestions WHERE guild_id = ?`).get(guildId);
      return panelMessage({
        key: 'suggestions', guildId, setting,
        section: 'Suggestions',
        title: 'Suggest an improvement',
        intro: 'Share one clear idea. Members vote on it and staff post a public response when its status changes.',
        statsLine: layouts.stats([['Received', countOf(totals, 'total')], ['In review', countOf(totals, 'active')], ['Implemented', countOf(totals, 'implemented')]]),
        sections: [{ title: 'Good suggestions', body: 'Say what should change, why it helps and who it helps. One idea per suggestion keeps voting meaningful.' }],
        controls: [ui.actionRow(ui.button(cid('suggest', 'open'), 'Make a suggestion', 1))],
        tone: 'info',
      });
    },
  },

  vouches: {
    key: 'vouches',
    version: DEFINITION_VERSION,
    section: 'Reviews',
    privacy: 'public',
    build({ guildId, setting }) {
      const database = require('../db/connection').db();
      const recent = database.prepare(`SELECT rating, experience, target_id FROM vouches WHERE guild_id = ? AND status = 'approved' ORDER BY id DESC LIMIT 3`).all(guildId);
      const aggregate = database.prepare(`SELECT COUNT(*) AS count, AVG(rating) AS average FROM vouches WHERE guild_id = ? AND status = 'approved' AND rating BETWEEN 1 AND 5`).get(guildId);
      const rated = countOf(aggregate, 'count');
      return panelMessage({
        key: 'vouches', guildId, setting,
        section: 'Reviews',
        title: rated ? `${text.stars(aggregate.average)} ${Number(aggregate.average).toFixed(1)} out of 5` : 'Community reviews',
        intro: rated ? `Based on ${text.plural(rated, 'rated review')} from members.` : 'No rated reviews yet — be the first to share an experience.',
        sections: [
          ...(recent.length ? [{ title: 'Latest', body: recent.map((row) => `${row.rating ? `${text.stars(row.rating)} ` : ''}${text.escape(text.truncate(row.experience || 'Feedback', 80))} — <@${row.target_id}>`).join('\n') }] : []),
          { title: 'Writing a review', body: 'Describe a real interaction or purchase and keep it specific. Never include passwords, codes, private messages or payment details.' },
        ],
        controls: [ui.actionRow(
          ui.button(cid('vouch', 'open'), 'Write a review', 1),
          ui.button(cid('vouch', 'browse'), 'Read reviews', 2),
        )],
        tone: 'highlight',
      });
    },
  },

  ticketTranscripts: {
    key: 'ticketTranscripts',
    version: DEFINITION_VERSION,
    section: 'Ticket archive',
    privacy: 'archive',
    build({ guildId, setting }) {
      const database = require('../db/connection').db();
      const total = countOf(database.prepare(`SELECT COUNT(*) AS n FROM ticket_transcripts t JOIN tickets k ON k.id = t.ticket_id WHERE k.guild_id = ?`).get(guildId));
      const satisfaction = database.prepare('SELECT COUNT(*) AS n, AVG(rating) AS average FROM ticket_feedback WHERE guild_id = ?').get(guildId);
      const latest = database.prepare(`SELECT k.id, k.category, t.messages FROM ticket_transcripts t JOIN tickets k ON k.id = t.ticket_id WHERE k.guild_id = ? ORDER BY t.created_at DESC LIMIT 3`).all(guildId);
      return panelMessage({
        key: 'ticketTranscripts', guildId, setting,
        section: 'Ticket archive',
        title: 'Transcript archive',
        intro: 'Private record of closed tickets. A transcript is saved here before a ticket channel is deleted.',
        statsLine: layouts.stats([['Saved', total], ['Rated sessions', countOf(satisfaction)], ...(countOf(satisfaction) ? [['Average rating', `${Number(satisfaction.average).toFixed(2)} / 5`]] : [])]),
        sections: [{ title: 'Most recent', body: latest.length ? latest.map((row) => `Ticket #${row.id} · ${row.category} · ${text.plural(row.messages, 'message')}`).join('\n') : 'No transcripts saved yet.' }],
        controls: [ui.actionRow(ui.button(cid('ticket', 'archive'), 'Search transcripts', 2))],
        tone: 'muted',
      });
    },
  },

  staff: {
    key: 'staff',
    version: DEFINITION_VERSION,
    section: 'Staff',
    privacy: 'staff',
    build({ guildId, setting }) {
      const database = require('../db/connection').db();
      const queue = database.prepare(`SELECT COUNT(*) AS open,
          SUM(CASE WHEN status IN ('open','closing') AND (claimed_by IS NULL OR claimed_by = '') THEN 1 ELSE 0 END) AS unassigned,
          SUM(CASE WHEN status IN ('open','closing') AND priority IN ('high','urgent') THEN 1 ELSE 0 END) AS priority,
          MIN(CASE WHEN status IN ('open','closing') THEN created_at END) AS oldest
        FROM tickets WHERE guild_id = ? AND status IN ('open','closing')`).get(guildId);
      const count = (sql) => countOf(database.prepare(sql).get(guildId));
      const pendingVouches = count(`SELECT COUNT(*) AS n FROM vouches WHERE guild_id = ? AND status = 'pending'`);
      const pendingApps = count(`SELECT COUNT(*) AS n FROM applications WHERE guild_id = ? AND status = 'pending'`);
      const pendingSuggestions = count(`SELECT COUNT(*) AS n FROM suggestions WHERE guild_id = ? AND status = 'pending'`);
      const activeGiveaways = count(`SELECT COUNT(*) AS n FROM giveaways WHERE guild_id = ? AND status = 'active'`);
      const recentIncidents = countOf(database.prepare(`SELECT COUNT(*) AS n FROM automod_incidents WHERE guild_id = ? AND created_at >= ?`).get(guildId, Date.now() - 86_400_000));
      const store = require('../systems/storefront').dashboard(guildId);
      const metrics = require('../systems/support').metrics(guildId);
      return panelMessage({
        key: 'staff', guildId, setting,
        section: 'Staff',
        title: 'Team workload',
        intro: 'What is waiting for the team. Numbers refresh automatically.',
        statsLine: layouts.stats([['Open tickets', countOf(queue, 'open')], ['Unassigned', countOf(queue, 'unassigned')], ['Urgent', countOf(queue, 'priority')], ['Past target', metrics.overdue]]),
        sections: [
          { title: 'Review queues', body: text.facts([['Reviews', pendingVouches], ['Suggestions', pendingSuggestions], ['Applications', pendingApps]]) },
          { title: 'Orders', body: text.facts([['Needing action', store.needs_action || 0], ['In fulfilment', store.fulfilling || 0], ['Active listings', store.activeProducts || 0], ['Low stock', store.lowStockProducts]]) },
          { title: 'Community health', body: text.facts([
            ['Live giveaways', activeGiveaways],
            ['AutoMod incidents (24h)', recentIncidents],
            ['Satisfaction', metrics.satisfaction === null || metrics.satisfaction === undefined ? 'not rated yet' : `${Number(metrics.satisfaction).toFixed(2)} / 5`],
          ]) },
          ...(queue?.oldest ? [{ title: 'Oldest open ticket', body: `Opened ${text.relative(queue.oldest)}` }] : []),
        ],
        controls: [ui.actionRow(
          ui.button(cid('staff', 'dashboard'), 'My dashboard', 1),
          ui.button(cid('staff', 'pending'), 'Review queues', 2),
          ui.button(cid('store', 'staffOrders'), 'Orders', 2),
          ui.button(cid('ticket', 'archive'), 'Transcripts', 2),
        )],
        tone: 'neutral',
      });
    },
  },

  partnerships: {
    key: 'partnerships',
    version: DEFINITION_VERSION,
    section: 'Partnerships',
    privacy: 'public',
    build({ guildId, setting }) {
      const requirements = setting(guildId, 'partnership.requirements', null)
        || 'Your server name, active member count, what your community is about, how you would promote the partnership and what both sides gain.';
      return panelMessage({
        key: 'partnerships', guildId, setting,
        section: 'Partnerships',
        title: 'Partner with us',
        intro: 'We partner with communities that are a good fit for our members. Requests go to a private review.',
        sections: [
          { title: 'Include', body: text.truncate(requirements, 800) },
          { title: 'What happens next', body: 'The team checks fit, activity and mutual value and replies in your request. A request is not an automatic approval or an advertising slot.' },
        ],
        controls: [ui.actionRow(ui.button(cid('apply', 'open', 'partnership'), 'Request a partnership', 1))],
        tone: 'brand',
      });
    },
  },

  support: {
    key: 'support',
    version: DEFINITION_VERSION,
    section: 'Support',
    privacy: 'public',
    build({ guildId, setting }) {
      const articles = require('../systems/support').listArticles(guildId, 25);
      return panelMessage({
        key: 'support', guildId, setting,
        section: 'Support',
        title: 'Get help',
        intro: 'Choose what you need help with. A private ticket opens that only you and the team can see.',
        sections: [
          ...(articles.length ? [{ title: 'Quick answers', body: `${text.plural(articles.length, 'help article')} cover common questions — check them first for an instant answer.` }] : []),
          { title: 'In your ticket', body: 'Describe the issue and include an order reference if you have one. Use /ticket close-request when you are done.' },
          { title: 'Stay safe', body: 'Staff never need your password, recovery codes or full card details.' },
        ],
        controls: [
          ui.actionRow(ui.select(cid('ticket', 'open'), 'What do you need help with?', TICKET_CATEGORIES)),
          ...(articles.length ? [ui.actionRow(ui.button(cid('support', 'faq'), 'Quick answers', 2))] : [ui.actionRow(ui.button(cid('support', 'faq'), 'Help articles', 2))]),
        ],
        tone: 'info',
      });
    },
  },

  applications: {
    key: 'applications',
    version: DEFINITION_VERSION,
    section: 'Applications',
    privacy: 'public',
    build({ guildId, setting }) {
      return panelMessage({
        key: 'applications', guildId, setting,
        section: 'Applications',
        title: 'Join the team',
        intro: 'Choose an application. Your answers go to a private review and are never posted publicly.',
        sections: [
          { title: 'Open applications', body: APPLICATION_TYPES.map((type) => `**${type.label}** · ${type.description}`).join('\n') },
          { title: 'After you apply', body: 'You get a confirmation straight away and a message when a decision is made. Please do not submit a second application while one is pending.' },
        ],
        controls: [ui.actionRow(ui.select(cid('apply', 'choose'), 'Choose an application', APPLICATION_TYPES))],
        tone: 'brand',
      });
    },
  },

  verification: {
    key: 'verification',
    version: 9,
    retired: true,
    section: 'Member access',
    privacy: 'public',
    build({ guildId, setting }) {
      return panelMessage({
        key: 'verification', guildId, setting, section: 'Member access', title: 'Member access is automatic',
        intro: 'You receive the Member role when you join. This older verification message is retired and needs no action.',
        sections: [{ title: 'Missing access?', body: 'Open a support ticket and the team will check it.' }],
      });
    },
  },

  roles: {
    key: 'roles',
    version: 11,
    retired: true,
    section: 'Member access',
    privacy: 'public',
    build({ guildId, setting }) {
      return panelMessage({
        key: 'roles', guildId, setting, section: 'Member access', title: 'Member access is automatic',
        intro: 'EREBUS assigns the Member role when you join. There is no role to claim here.',
        sections: [{ title: 'Need help?', body: 'Contact the team through the support panel.' }],
      });
    },
  },
};

/** Channel names each panel is usually given (suggestions only; never applied silently). */
const NAME_RULES = {
  clips: /clip|media|highlight|montage/,
  giveaways: /giveaway|give-?away|\bgw\b/,
  suggestions: /suggest|idea/,
  vouches: /vouch|feedback|review/,
  partnerships: /partner/,
  support: /support|help-?desk|tickets?$/,
  applications: /application|apply/,
  rules: /rule|information/,
  purchase: /purchase|shop|store/,
  ticketTranscripts: /transcript|ticket-?archive/,
  staff: /staff|team-?only|mod-?hub/,
};

module.exports = definitions;
Object.defineProperties(module.exports, {
  TICKET_CATEGORIES: { value: TICKET_CATEGORIES },
  APPLICATION_TYPES: { value: APPLICATION_TYPES },
  DEFAULT_RULES: { value: DEFAULT_RULES },
  PURCHASE_STATES: { value: PURCHASE_STATES },
  NAME_RULES: { value: NAME_RULES },
  BANNERS: { value: BANNERS },
  DEFINITION_VERSION: { value: DEFINITION_VERSION },
  formatRules: { value: formatRules },
});
