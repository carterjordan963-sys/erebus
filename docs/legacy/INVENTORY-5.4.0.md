# EREBUS 5.4.0 runtime inventory

Generated from the shipped command registry, handlers, managed-panel renders and migrated SQLite schema.
The published column follows EREBUS registration. Discord channel access and runtime authorization still apply.

## Command registration

| Command | Published |
| --- | --- |
| `/announce` | Yes |
| `/application` | Yes |
| `/automation` | Loaded for internal use |
| `/automod` | Yes |
| `/backup` | Yes |
| `/config` | Loaded for internal use |
| `/control` | Yes |
| `/custom` | Loaded for internal use |
| `/giveaway` | Yes |
| `/help` | Yes |
| `/level` | Yes |
| `/moderation` | Yes |
| `/panels` | Yes |
| `/poll` | Yes |
| `/purchase` | Yes |
| `/reminder` | Yes |
| `/rename` | Yes |
| `/request` | Yes |
| `/rules` | Yes |
| `/security` | Yes |
| `/server` | Loaded for internal use |
| `/setup` | Yes |
| `/staff` | Yes |
| `/starboard` | Loaded for internal use |
| `/suggestion` | Yes |
| `/support` | Yes |
| `/ticket` | Yes |
| `/voice` | Loaded for internal use |
| `/vouch` | Yes |
| `/welcome` | Yes |

## Commands, subcommands, and options

- `/announce send` — Publish now · `channel` (required) · `title` (required, length 120) · `body` (required, length 3000)
- `/announce preview` — See it before it goes out · `title` (required, length 120) · `body` (required, length 3000)
- `/announce schedule` — Publish later · `channel` (required) · `in` (required) · `title` (required, length 120) · `body` (required, length 3000)
- `/application pending` — Applications waiting for review
- `/application set-role` — Assign a follow-up role after approval · `kind` (required, choices staff, partnership, creator) · `role` (required)
- `/application roles` — Show configured approval roles
- `/automation add` — Create a workflow · `name` (required, length 60) · `trigger` (required, choices member.join, message.contains, member.role_add) · `contains` (optional, length 200) · `trigger_role` (optional) · `add_role` (optional) · `remove_role` (optional) · `channel` (optional) · `message` (optional, length 900) · `dm` (optional) · `cooldown` (optional, value 0, value 604800)
- `/automation list` — Show every workflow
- `/automation remove` — Delete a workflow · `name` (required)
- `/automation toggle` — Turn a workflow on or off · `name` (required) · `enabled` (required)
- `/automod status` — Show every rule and its current settings
- `/automod enable` — Turn the AutoMod engine on or off for this server · `enabled` (required)
- `/automod rule` — Configure one rule · `rule` (required, choices invites, phishing, links, words, mentions, caps, emoji, spam, repeat, unicode, attachments, stickers, newaccount) · `on` (optional) · `action` (optional, choices log, delete, warn, timeout) · `limit` (optional, value 1, value 100) · `window` (optional, value 2, value 120) · `timeout` (optional)
- `/automod words` — Manage prohibited words · `operation` (required, choices add, remove, list) · `word` (optional, length 60)
- `/automod domains` — Manage allowed and blocked link domains · `list` (required, choices allowed, blocked) · `operation` (required, choices add, remove, list) · `domain` (optional, length 100)
- `/automod exempt` — Exempt a role, channel or member from AutoMod · `operation` (required, choices add, remove) · `role` (optional) · `channel` (optional) · `member` (optional)
- `/automod accountage` — Minimum account age (days) before a member may post links · `days` (required, value 0, value 365)
- `/automod escalation` — Punishment steps for repeated warnings · `operation` (required, choices set, remove, list) · `warns` (optional, value 1, value 50) · `action` (optional, choices timeout, kick, ban) · `duration` (optional)
- `/automod incidents` — Recent AutoMod actions and 7-day totals
- `/backup create` — Capture roles, channels and EREBUS settings · `name` (required, length 80)
- `/backup list` — List recent server snapshots
- `/backup preview` — Preview a snapshot without changing the server · `id` (required, value 1)
- `/backup restore` — Review and apply a safe additive restore · `id` (required, value 1)
- `/backup history` — Review previous restore attempts
- `/config view` — Show the current configuration
- `/config channel` — Set the channel for a feature · `feature` (required, choices clips, giveaways, suggestions, vouches, partnerships, support, applications, welcome, applicationReview, vouchReview, ticketCategory, ticketTranscripts) · `channel` (required)
- `/config staff` — Toggle a trusted role; standard staff, support and moderator roles are detected automatically · `role` (required)
- `/config staff-reset` — Reset to safe automatic staff-role detection
- `/config member-role` — Configure the role EREBUS automatically gives members on join · `action` (required, choices view, set, clear) · `role` (optional)
- `/config log` — Send a log type to a channel · `kind` (required, choices default, messages, member.roles, channels, ticket, giveaway, moderation.ban, security) · `channel` (required)
- `/control` — Open the EREBUS control center
- `/custom command add` — Create or replace a custom command · `name` (required, length 32) · `response` (required, length 1500) · `staff_only` (optional)
- `/custom command remove` — Delete a custom command · `name` (required)
- `/custom command list` — Show every custom command
- `/custom autoresponder add` — Add or replace an autoresponder · `trigger` (required, length 100) · `response` (required, length 1500)
- `/custom autoresponder remove` — Delete an autoresponder · `trigger` (required)
- `/custom autoresponder list` — Show every autoresponder
- `/custom prefix` — Change the command prefix · `prefix` (required, length 3)
- `/giveaway create` — Start a giveaway · `prize` (required, length 100) · `duration` (required) · `winners` (optional, value 1, value 20) · `description` (optional, length 400) · `required_role` (optional) · `min_account_days` (optional, value 1) · `channel` (optional)
- `/giveaway end` — End a giveaway now · `id` (required)
- `/giveaway reroll` — Draw new winners · `id` (required)
- `/giveaway list` — Show active giveaways
- `/help` — Find EREBUS commands and support options
- `/level rank` — Show a member’s level and XP · `member` (optional)
- `/level top` — Show the server leaderboard
- `/level config` — Change how XP is earned · `enabled` (optional) · `message_xp` (optional, value 1, value 200) · `cooldown` (optional, value 0, value 3600) · `voice_xp` (optional, value 0, value 100) · `announce_channel` (optional) · `announce` (optional)
- `/level reward` — Give a role at a level, or clear one · `level` (required, value 1, value 200) · `role` (optional)
- `/moderation ban` — Ban a member · `member` (required) · `reason` (optional, length 300) · `duration` (optional)
- `/moderation kick` — Kick a member · `member` (required) · `reason` (optional, length 300)
- `/moderation timeout` — Time a member out · `member` (required) · `duration` (required) · `reason` (optional, length 300)
- `/moderation untimeout` — Remove a timeout · `member` (required)
- `/moderation warn` — Add a warning to a member record · `member` (required) · `reason` (required, length 300)
- `/moderation history` — Case history for a member · `member` (required)
- `/moderation unban` — Unban a user by id · `user_id` (required, length 25) · `reason` (optional, length 300)
- `/moderation case` — Look up one case · `number` (required, value 1)
- `/moderation reason` — Edit the reason on a case · `number` (required, value 1) · `reason` (required, length 300)
- `/moderation clear` — Delete recent messages in this channel · `count` (required, value 1, value 100)
- `/panels list` — Every panel and its state
- `/panels setup` — Find existing channels by name and bind the panels to them
- `/panels preview` — Inspect a panel without posting it · `panel` (required, choices rules, purchase, clips, giveaways, suggestions, vouches, ticketTranscripts, staff, partnerships, support, applications)
- `/panels sync` — Update panels in place · `panel` (optional, choices rules, purchase, clips, giveaways, suggestions, vouches, ticketTranscripts, staff, partnerships, support, applications)
- `/panels repair` — Re-post panels whose message was deleted · `panel` (optional, choices rules, purchase, clips, giveaways, suggestions, vouches, ticketTranscripts, staff, partnerships, support, applications)
- `/panels bind` — Attach a panel to a channel · `panel` (required, choices rules, purchase, clips, giveaways, suggestions, vouches, ticketTranscripts, staff, partnerships, support, applications) · `channel` (required)
- `/panels disable` — Stop syncing a panel · `panel` (required, choices rules, purchase, clips, giveaways, suggestions, vouches, ticketTranscripts, staff, partnerships, support, applications)
- `/poll create` — Post a poll · `question` (required, length 200) · `options` (required, length 400) · `duration` (optional)
- `/poll end` — Close a poll now · `id` (required)
- `/purchase publish` — Publish the storefront panel in an existing channel · `channel` (required)
- `/purchase status` — Set whether new purchase requests are open · `state` (required, choices available, temporarily_down, maintenance, coming_soon, sold_out) · `message` (optional, length 700)
- `/purchase configure` — Set the storefront description and external store URL · `description` (required, length 800) · `url` (optional, length 512)
- `/purchase preview` — Preview the public storefront panel privately
- `/purchase catalog` — Browse the active product catalog privately
- `/purchase product-add` — Add a product to the live catalog · `name` (required, length 90) · `sku` (required, length 24) · `price` (required, length 16) · `description` (required, length 900) · `stock` (optional, value -1, value 1000000) · `category` (optional, length 50) · `currency` (optional, length 3) · `image_url` (optional, length 512)
- `/purchase product-edit` — Edit an existing catalog listing · `id` (required, value 1) · `name` (optional, length 90) · `price` (optional, length 16) · `description` (optional, length 900) · `category` (optional, length 50) · `image_url` (optional, length 512)
- `/purchase product-archive` — Hide a product without deleting order history · `id` (required, value 1)
- `/purchase products` — View active and archived product listings
- `/purchase stock` — Set a product stock level · `id` (required, value 1) · `quantity` (required, value -1, value 1000000)
- `/purchase orders` — View recent customer orders · `status` (optional, choices all, requested, awaiting_payment, paid, processing, ready, completed, cancelled, refunded)
- `/purchase order-update` — Update a customer order and its stock record · `code` (required, length 20) · `status` (required, choices requested, awaiting_payment, paid, processing, ready, completed, cancelled, refunded) · `note` (optional, length 900) · `payment_reference` (optional, length 160)
- `/purchase track` — Check your own order or a staff-accessible order · `code` (required, length 20)
- `/purchase dashboard` — View sales, fulfilment and inventory health
- `/purchase payment-configure` — Set customer payment link and instructions · `instructions` (required, length 700) · `url` (optional, length 512)
- `/purchase policy` — Set the storefront fulfilment and refund policy · `text` (required, length 900)
- `/purchase promo-create` — Create a percentage promo code · `code` (required, length 20) · `percent` (required, value 1, value 90) · `max_uses` (optional, value 0, value 100000) · `expires_hours` (optional, value 1, value 8760)
- `/purchase promo-disable` — Disable a promo code · `code` (required, length 20)
- `/reminder set` — Set a reminder · `when` (required) · `what` (required, length 900) · `repeat` (optional, choices none, daily, weekly)
- `/reminder list` — Show your pending reminders
- `/reminder cancel` — Cancel a reminder · `id` (required)
- `/rename all` — Preview unique gamer-style nicknames for members who joined recently · `days` (optional, value 1, value 7)
- `/rename status` — Check a nickname batch and its results · `job_id` (required, value 1)
- `/rename restore` — Preview restoring the original nicknames from a completed batch · `job_id` (required, value 1)
- `/request close` — Send a closure request to the ticket opener · `reason` (optional, length 350)
- `/rules publish` — Publish the rules panel in an existing channel · `channel` (required)
- `/rules set` — Replace the rules shown in the panel · `text` (required, length 3500)
- `/rules reset` — Restore the default EREBUS rules
- `/rules preview` — Preview the rules panel privately
- `/security status` — Show the current protection state
- `/security incidents` — Show the latest security incidents
- `/security config` — Change protection thresholds · `antiraid` (optional) · `raid_threshold` (optional, value 3, value 100) · `raid_window` (optional, value 5, value 600) · `raid_action` (optional, choices alert, quarantine) · `antinuke` (optional) · `nuke_threshold` (optional, value 2, value 50) · `nuke_window` (optional, value 5, value 600) · `quarantine_role` (optional)
- `/security panic` — Lock public channels immediately
- `/security recover` — End the lockdown and restore channels
- `/server info` — Counts and system status
- `/server audit` — Inspect server structure, configuration and missing permissions
- `/server permissions` — Review role permission exposure and EREBUS access levels
- `/server cases` — Recent moderation cases
- `/setup all` — Audit your server and prepare a complete, safe configuration preview
- `/setup status` — Show whether the main EREBUS systems are configured
- `/setup audit` — Review the latest setup run, completed actions and any interrupted step
- `/setup access` — Review a member’s effective staff permissions and preview repairs · `member` (required)
- `/setup access-map` — Bind a staff access destination by channel ID · `purpose` (required, choices main, support, general, partyUp, staffChat) · `channel` (required)
- `/setup archive-access` — Configure a role’s separate permission to read ticket archives · `role` (required) · `enabled` (required)
- `/setup ticket-route` — Bind a ticket queue to an existing category · `queue` (required, choices general, purchase, order, payment, report, partnership, other) · `category` (required)
- `/setup ticket-policy` — Review or configure ticket request and reviewer access · `queue` (required, choices general, purchase, order, payment, report, partnership, other) · `reviewer` (optional) · `allowed` (optional) · `defaults` (optional) · `participants` (optional)
- `/staff dashboard` — Show live staff queue counts
- `/staff member` — View a private member profile and moderation summary · `member` (required)
- `/staff publish` — Publish the staff panel in an existing private channel · `channel` (required)
- `/staff tickets` — List the latest open support tickets
- `/staff transcripts` — Browse the saved ticket transcript archive · `page` (optional, value 1, value 10000)
- `/staff pending` — Review pending vouches, applications and suggestions
- `/staff note` — Add a private staff note to a member · `member` (required) · `text` (required, length 900)
- `/staff notes` — Read private staff notes for a member · `member` (required)
- `/staff logs` — Show recent EREBUS staff and system audit events
- `/starboard setup` — Choose the channel and reaction · `channel` (required) · `emoji` (optional, length 60) · `threshold` (optional, value 1, value 50)
- `/starboard status` — Show the current starboard settings
- `/starboard disable` — Turn the starboard off
- `/suggestion status` — Change a suggestion status · `id` (required) · `status` (required, choices review, approved, denied, implemented, pending)
- `/suggestion list` — Recent suggestions
- `/suggestion respond` — Post a staff response to a suggestion · `id` (required) · `message` (required, length 1000)
- `/support faq` — Search the public help center · `query` (required, length 80)
- `/support faq-add` — Publish or update a help article · `slug` (required, length 48) · `title` (required, length 100) · `body` (required, length 3500)
- `/support faq-list` — List published help articles
- `/support faq-remove` — Unpublish a help article · `slug` (required, length 48)
- `/support macro-add` — Save or update a staff reply template · `slug` (required, length 48) · `title` (required, length 100) · `body` (required, length 1800)
- `/support macro-list` — List saved staff reply templates
- `/support macro-remove` — Archive a staff reply template · `slug` (required, length 48)
- `/support reply` — Send a saved reply inside the current ticket · `slug` (required, length 48)
- `/support metrics` — Review response times and customer satisfaction
- `/support sla` — Set first-response targets by ticket priority · `priority` (required, choices low, normal, high, urgent) · `minutes` (required, value 5, value 10080)
- `/ticket close` — Confirm a staff close and archive the ticket transcript · `reason` (optional, length 350)
- `/ticket close-request` — Ask staff to close your active ticket · `reason` (optional, length 350)
- `/ticket close-cancel` — Withdraw a closure request you made · `reason` (optional, length 350)
- `/ticket close-approve` — Approve a member’s closure request and archive the ticket · `reason` (optional, length 350)
- `/ticket close-deny` — Decline a closure request and leave the ticket open · `reason` (required, length 350)
- `/ticket reopen` — Open a private follow-up linked to a closed ticket · `id` (required, value 1)
- `/ticket manage` — Open private staff controls for the current ticket
- `/ticket assign` — Assign this ticket to an eligible staff member · `member` (optional)
- `/ticket transfer` — Move this ticket to another configured support queue · `queue` (required, choices general, purchase, order, payment, report, partnership, other)
- `/ticket add` — Add someone to this ticket · `member` (required)
- `/ticket remove` — Remove someone from this ticket · `member` (required)
- `/ticket stats` — Ticket queue overview
- `/ticket status` — Check staff-only ticket queues and archive permissions
- `/ticket transcripts` — Browse the full ticket history and saved transcript archive · `status` (optional, choices all, open, closed) · `member` (optional) · `limit` (optional, value 5, value 15) · `page` (optional, value 1, value 10000)
- `/ticket transcript` — Retrieve a saved ticket transcript · `id` (required)
- `/ticket inactivity` — Review or configure inactivity closing · `warning_hours` (optional, value 0, value 336) · `close_hours` (optional, value 1, value 336) · `queue` (optional, choices general, purchase, order, payment, report, partnership, other) · `pause` (optional)
- `/voice setup` — Choose the join channel · `hub` (required) · `category` (optional)
- `/voice status` — Show the current configuration
- `/voice disable` — Stop creating channels
- `/vouch check` — Show approved vouches for a member · `member` (required)
- `/vouch panel` — Publish the public vouch panel in a channel · `channel` (required)
- `/vouch review-channel` — Set a private staff review channel; omit to publish vouches immediately · `channel` (optional)
- `/vouch status` — Check vouch panel, channel permissions and staff review readiness
- `/welcome preview` — Preview the welcome card privately
- `/welcome test` — Send a test to the configured welcome channel
- `/welcome settings` — Show the current welcome configuration
- `/welcome channel` — Choose the channel for new-member welcomes · `destination` (required)
- `/welcome toggle` — Enable or pause automatic welcome messages · `enabled` (required)
- `/welcome message` — Customize the welcome text · `text` (required, length 500)
- `/welcome reset` — Restore the default EREBUS welcome text

## Persistent component routes

IDs use the format `e3:<domain>:<action>[:arguments]`. Rows include compatibility handlers for previously deployed messages.

| Kind and route | Handler |
| --- | --- |
| `button:apply:approve` | [src/systems/applications.js:166](../src/systems/applications.js#L166) |
| `button:apply:deny` | [src/systems/applications.js:167](../src/systems/applications.js#L167) |
| `button:apply:open` | [src/systems/applications.js:77](../src/systems/applications.js#L77) |
| `button:backup:apply` | [src/commands/backup.js:100](../src/commands/backup.js#L100) |
| `button:clip:open` | [src/systems/clips.js:148](../src/systems/clips.js#L148) |
| `button:ctrl:health` | [src/systems/control.js:454](../src/systems/control.js#L454) |
| `button:ctrl:home` | [src/systems/control.js:442](../src/systems/control.js#L442) |
| `button:ctrl:modules` | [src/systems/control.js:448](../src/systems/control.js#L448) |
| `button:ctrl:openQuick` | [src/systems/control.js:464](../src/systems/control.js#L464) |
| `button:ctrl:panic` | [src/systems/control.js:600](../src/systems/control.js#L600) |
| `button:ctrl:recover` | [src/systems/control.js:616](../src/systems/control.js#L616) |
| `button:ctrl:sync` | [src/systems/control.js:582](../src/systems/control.js#L582) |
| `button:ctrl:toggle` | [src/systems/control.js:469](../src/systems/control.js#L469) |
| `button:gw:enter` | [src/systems/giveaways.js:168](../src/systems/giveaways.js#L168) |
| `button:panels:applySetup` | [src/services/panels.js:270](../src/services/panels.js#L270) |
| `button:panels:cancelSetup` | [src/services/panels.js:291](../src/services/panels.js#L291) |
| `button:poll:vote` | [src/systems/polls.js:89](../src/systems/polls.js#L89) |
| `button:rename:apply` | [src/systems/renamer.js:320](../src/systems/renamer.js#L320) |
| `button:rename:cancel` | [src/systems/renamer.js:338](../src/systems/renamer.js#L338) |
| `button:rename:restore` | [src/systems/renamer.js:352](../src/systems/renamer.js#L352) |
| `button:setup:apply` | [src/systems/setup.js:1678](../src/systems/setup.js#L1678) |
| `button:setup:cancel` | [src/systems/setup.js:1705](../src/systems/setup.js#L1705) |
| `button:setup:staffAccessApply` | [src/services/staffAccess.js:191](../src/services/staffAccess.js#L191) |
| `button:staff:dashboard` | [src/commands/staff.js:168](../src/commands/staff.js#L168) |
| `button:staff:pending` | [src/commands/staff.js:173](../src/commands/staff.js#L173) |
| `button:store:browse` | [src/systems/storefront.js:581](../src/systems/storefront.js#L581) |
| `button:store:request` | [src/systems/storefront.js:597](../src/systems/storefront.js#L597) |
| `button:store:staffOrders` | [src/systems/storefront.js:612](../src/systems/storefront.js#L612) |
| `button:suggest:open` | [src/systems/suggestions.js:60](../src/systems/suggestions.js#L60) |
| `button:suggest:vote` | [src/systems/suggestions.js:104](../src/systems/suggestions.js#L104) |
| `button:support:faq` | [src/systems/support.js:227](../src/systems/support.js#L227) |
| `button:support:feedback` | [src/systems/support.js:234](../src/systems/support.js#L234) |
| `button:ticket:archive` | [src/systems/tickets.js:1398](../src/systems/tickets.js#L1398) |
| `button:ticket:cancelCloseRequest` | [src/systems/tickets.js:808](../src/systems/tickets.js#L808) |
| `button:ticket:claim` | [src/systems/tickets.js:601](../src/systems/tickets.js#L601) |
| `button:ticket:close` | [src/systems/tickets.js:821](../src/systems/tickets.js#L821) |
| `button:ticket:closeCancel` | [src/systems/tickets.js:823](../src/systems/tickets.js#L823) |
| `button:ticket:closeConfirm` | [src/systems/tickets.js:820](../src/systems/tickets.js#L820) |
| `button:ticket:closeConfirmed` | [src/systems/tickets.js:822](../src/systems/tickets.js#L822) |
| `button:ticket:closureAccept` | [src/systems/tickets.js:818](../src/systems/tickets.js#L818) |
| `button:ticket:closureDeny` | [src/systems/tickets.js:816](../src/systems/tickets.js#L816) |
| `button:ticket:note` | [src/systems/tickets.js:1014](../src/systems/tickets.js#L1014) |
| `button:ticket:openType` | [src/systems/tickets.js:576](../src/systems/tickets.js#L576) |
| `button:ticket:requestClose` | [src/systems/tickets.js:800](../src/systems/tickets.js#L800) |
| `button:ticket:transcript` | [src/systems/tickets.js:1036](../src/systems/tickets.js#L1036) |
| `button:verify:go` | [src/systems/verification.js:9](../src/systems/verification.js#L9) |
| `button:voice:hide` | [src/systems/tempvoice.js:172](../src/systems/tempvoice.js#L172) |
| `button:voice:limit` | [src/systems/tempvoice.js:207](../src/systems/tempvoice.js#L207) |
| `button:voice:lock` | [src/systems/tempvoice.js:161](../src/systems/tempvoice.js#L161) |
| `button:voice:rename` | [src/systems/tempvoice.js:183](../src/systems/tempvoice.js#L183) |
| `button:vouch:approve` | [src/systems/vouches.js:380](../src/systems/vouches.js#L380) |
| `button:vouch:browse` | [src/systems/vouches.js:308](../src/systems/vouches.js#L308) |
| `button:vouch:deny` | [src/systems/vouches.js:381](../src/systems/vouches.js#L381) |
| `button:vouch:open` | [src/systems/vouches.js:165](../src/systems/vouches.js#L165) |
| `button:vouch:rate` | [src/systems/vouches.js:198](../src/systems/vouches.js#L198) |
| `modal:apply:submit` | [src/systems/applications.js:81](../src/systems/applications.js#L81) |
| `modal:clip:submit` | [src/systems/clips.js:153](../src/systems/clips.js#L153) |
| `modal:store:checkout` | [src/systems/storefront.js:607](../src/systems/storefront.js#L607) |
| `modal:suggest:submit` | [src/systems/suggestions.js:78](../src/systems/suggestions.js#L78) |
| `modal:ticket:closeSubmit` | [src/systems/tickets.js:827](../src/systems/tickets.js#L827) |
| `modal:ticket:intake` | [src/systems/tickets.js:582](../src/systems/tickets.js#L582) |
| `modal:ticket:noteSubmit` | [src/systems/tickets.js:1026](../src/systems/tickets.js#L1026) |
| `modal:voice:limitSubmit` | [src/systems/tempvoice.js:226](../src/systems/tempvoice.js#L226) |
| `modal:voice:renameSubmit` | [src/systems/tempvoice.js:197](../src/systems/tempvoice.js#L197) |
| `modal:vouch:submit` | [src/systems/vouches.js:209](../src/systems/vouches.js#L209) |
| `select:apply:choose` | [src/systems/applications.js:70](../src/systems/applications.js#L70) |
| `select:ctrl:chooseChannel` | [src/systems/control.js:477](../src/systems/control.js#L477) |
| `select:ctrl:chooseLog` | [src/systems/control.js:496](../src/systems/control.js#L496) |
| `select:ctrl:open` | [src/systems/control.js:459](../src/systems/control.js#L459) |
| `select:ctrl:setAdmins` | [src/systems/control.js:559](../src/systems/control.js#L559) |
| `select:ctrl:setChannel` | [src/systems/control.js:514](../src/systems/control.js#L514) |
| `select:ctrl:setLog` | [src/systems/control.js:530](../src/systems/control.js#L530) |
| `select:ctrl:setMember` | [src/systems/control.js:542](../src/systems/control.js#L542) |
| `select:ctrl:setStaff` | [src/systems/control.js:569](../src/systems/control.js#L569) |
| `select:store:pick` | [src/systems/storefront.js:589](../src/systems/storefront.js#L589) |
| `select:support:article` | [src/systems/support.js:228](../src/systems/support.js#L228) |
| `select:ticket:addParticipant` | [src/systems/tickets.js:1009](../src/systems/tickets.js#L1009) |
| `select:ticket:open` | [src/systems/tickets.js:571](../src/systems/tickets.js#L571) |
| `select:ticket:priority` | [src/systems/tickets.js:941](../src/systems/tickets.js#L941) |
| `select:ticket:removeParticipant` | [src/systems/tickets.js:1011](../src/systems/tickets.js#L1011) |
| `select:vouch:target` | [src/systems/vouches.js:175](../src/systems/vouches.js#L175) |

## Managed panel fixtures

The build renders empty-data fixtures and checks their text length, component count and interactive routes.

| Panel | Components | Display characters | Action IDs |
| --- | ---: | ---: | --- |
| rules | 6 | 843 | None in this fixture |
| purchase | 9 | 774 | `e3:store:browse` |
| clips | 9 | 601 | `e3:clip:open` |
| giveaways | 6 | 514 | None in this fixture |
| suggestions | 9 | 530 | `e3:suggest:open` |
| vouches | 10 | 612 | `e3:vouch:open`, `e3:vouch:browse` |
| ticketTranscripts | 9 | 393 | `e3:ticket:archive` |
| staff | 12 | 867 | `e3:staff:dashboard`, `e3:staff:pending`, `e3:ticket:archive`, `e3:store:staffOrders` |
| partnerships | 9 | 563 | `e3:apply:open:partnership` |
| support | 11 | 714 | `e3:support:faq`, `e3:ticket:open` |
| applications | 9 | 649 | `e3:apply:choose` |
| open ticket | 6 | 440 | None in this fixture |

## Message-producing source files

Counts locate candidate message and renderer calls for review. Some methods also serve non-message operations.

| Module | Direct message method calls | Shared renderer calls |
| --- | ---: | ---: |
| `src/commands/announce.js` | 1 | 4 |
| `src/commands/application.js` | 0 | 3 |
| `src/commands/automation.js` | 0 | 10 |
| `src/commands/automod.js` | 0 | 8 |
| `src/commands/backup.js` | 6 | 13 |
| `src/commands/config.js` | 0 | 19 |
| `src/commands/control.js` | 1 | 0 |
| `src/commands/custom.js` | 0 | 9 |
| `src/commands/giveaway.js` | 3 | 5 |
| `src/commands/help.js` | 0 | 1 |
| `src/commands/level.js` | 0 | 6 |
| `src/commands/moderation.js` | 3 | 9 |
| `src/commands/panels.js` | 2 | 8 |
| `src/commands/poll.js` | 2 | 4 |
| `src/commands/purchase.js` | 0 | 17 |
| `src/commands/reminder.js` | 0 | 5 |
| `src/commands/rename.js` | 3 | 1 |
| `src/commands/rules.js` | 0 | 4 |
| `src/commands/security.js` | 0 | 5 |
| `src/commands/server.js` | 2 | 6 |
| `src/commands/setup.js` | 0 | 7 |
| `src/commands/staff.js` | 2 | 10 |
| `src/commands/starboard.js` | 0 | 3 |
| `src/commands/suggestion.js` | 0 | 5 |
| `src/commands/support.js` | 1 | 11 |
| `src/commands/ticket.js` | 0 | 6 |
| `src/commands/voice.js` | 0 | 3 |
| `src/commands/vouch.js` | 0 | 5 |
| `src/commands/welcome.js` | 3 | 14 |
| `src/core/interactions.js` | 9 | 5 |
| `src/events/index.js` | 0 | 10 |
| `src/services/audit.js` | 1 | 0 |
| `src/services/channelAccess.js` | 1 | 0 |
| `src/services/panels.js` | 6 | 2 |
| `src/services/staffAccess.js` | 1 | 6 |
| `src/services/submissionPrompts.js` | 1 | 4 |
| `src/systems/announcements.js` | 1 | 2 |
| `src/systems/applications.js` | 7 | 7 |
| `src/systems/automation.js` | 2 | 0 |
| `src/systems/automod.js` | 1 | 1 |
| `src/systems/backups.js` | 2 | 0 |
| `src/systems/clips.js` | 4 | 5 |
| `src/systems/control.js` | 28 | 67 |
| `src/systems/custom.js` | 2 | 0 |
| `src/systems/giveaways.js` | 5 | 8 |
| `src/systems/leveling.js` | 1 | 5 |
| `src/systems/moderation.js` | 2 | 3 |
| `src/systems/panels/content.js` | 0 | 27 |
| `src/systems/polls.js` | 3 | 4 |
| `src/systems/reminders.js` | 1 | 1 |
| `src/systems/renamer.js` | 9 | 13 |
| `src/systems/security.js` | 2 | 4 |
| `src/systems/setup.js` | 6 | 16 |
| `src/systems/starboard.js` | 2 | 1 |
| `src/systems/storefront.js` | 7 | 20 |
| `src/systems/suggestions.js` | 6 | 5 |
| `src/systems/support.js` | 7 | 7 |
| `src/systems/tempvoice.js` | 7 | 5 |
| `src/systems/tickets.js` | 26 | 40 |
| `src/systems/verification.js` | 0 | 1 |
| `src/systems/vouches.js` | 8 | 7 |
| `src/systems/welcome.js` | 1 | 0 |

## Gateway events

- `shardDisconnect (1)`
- `clientReady (1)`
- `interactionCreate (1)`
- `guildMemberAdd (1)`
- `guildMemberRemove (1)`
- `guildMemberUpdate (1)`
- `messageDelete (1)`
- `messageUpdate (1)`
- `guildBanAdd (1)`
- `channelCreate (1)`
- `channelDelete (1)`
- `roleCreate (1)`
- `roleDelete (1)`
- `roleUpdate (1)`
- `messageCreate (1)`
- `messageReactionAdd (1)`
- `messageReactionRemove (1)`
- `voiceStateUpdate (1)`
- `error (1)`
- `warn (1)`

## Scheduled jobs

- `announcement.publish`
- `giveaway.end`
- `moderation.unban`
- `poll.end`
- `reminder.fire`
- `support.ticket-sla`
- `ticket.inactivity-sweep`

## Systems

- `announcements`
- `applications`
- `automation`
- `automod`
- `backups`
- `clips`
- `control`
- `custom`
- `giveaways`
- `leveling`
- `moderation`
- `polls`
- `reminders`
- `renamer`
- `security`
- `setup`
- `starboard`
- `storefront`
- `suggestions`
- `support`
- `tempvoice`
- `tickets`
- `verification`
- `vouches`
- `welcome`

## Migrations

- `001_core`
- `002_community`
- `003_support`
- `004_job_lock`
- `005_engagement`
- `006_security`
- `007_automod`
- `008_ticket_controls`
- `009_server_backups`
- `010_vouch_stars_and_drafts`
- `011_ticket_intake`
- `012_ticket_participant_overwrites`
- `013_setup_runs`
- `014_setup_run_journal`
- `015_vouch_publication`
- `016_setup_reconciliation`
- `017_setup_managed_categories`
- `018_seller_commerce`
- `019_support_experience`
- `020_ticket_inactivity`
- `021_ticket_close_requests`
- `022_member_nickname_batches`
- `023_ticket_close_request_command`
- `024_ticket_closure_workflow`

## SQLite tables

- `action_locks`
- `applications`
- `audit_log`
- `automation_runs`
- `automations`
- `automod_config`
- `automod_incidents`
- `autoresponders`
- `cases`
- `clips`
- `custom_commands`
- `giveaway_entries`
- `giveaway_winners`
- `giveaways`
- `guild_backup_restores`
- `guild_backups`
- `guild_settings`
- `jobs`
- `level_config`
- `level_rewards`
- `lockdown_channels`
- `member_levels`
- `migrations`
- `nickname_batch_members`
- `nickname_batches`
- `panel_relocations`
- `panels`
- `poll_votes`
- `polls`
- `reminders`
- `role_menu_options`
- `role_menus`
- `security_config`
- `security_incidents`
- `setup_managed_categories`
- `setup_managed_overwrites`
- `setup_run_events`
- `setup_runs`
- `staff_notes`
- `starboard_config`
- `starboard_entries`
- `store_coupons`
- `store_order_events`
- `store_orders`
- `store_products`
- `suggestion_votes`
- `suggestions`
- `support_articles`
- `support_macros`
- `temp_voice`
- `temp_voice_config`
- `ticket_close_requests`
- `ticket_feedback`
- `ticket_notes`
- `ticket_participants`
- `ticket_transcripts`
- `tickets`
- `verifications`
- `vouch_drafts`
- `vouches`
- `warn_escalation`
- `welcome_deliveries`
