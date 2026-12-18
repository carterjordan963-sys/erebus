# EREBUS 6.0.0 — Acceptance checklist

Every item of the final acceptance checklist in the rebuild brief, with its
status and the evidence behind it. Checked on 2026-12-03 with Node.js 24.14.1
and discord.js 14.28.1.

Statuses, as the brief defines them:

- **IMPLEMENTED AND TESTED** — implemented, and the tests or verification
  runs named in the evidence pass.
- **IMPLEMENTED, LIVE TEST REQUIRED** — implemented, but the behaviour
  depends on Discord and could not be verified without a live bot and server.
- **PARTIALLY IMPLEMENTED** — part of the requirement is met; the rest is
  described under [Open items](#open-items).
- **DONE** — a review, documentation or packaging step that was carried out;
  the evidence names the check.

No item is BLOCKED or NOT IMPLEMENTED. Every item with another status is
explained under [Open items](#open-items) with its reason, impact and next
action. Where a tested item also depends on Discord, the live step that
confirms it is named (L0–L15, at the end).

Nothing in this release has been run against a live Discord server. The tests
use a simulated server (`tests/helpers/fakeDiscord.js`).

## Source and architecture

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 1 | All project-owned files inventoried and reviewed | DONE | All 243 files of the 5.4.1 archive were listed (161 JavaScript, 49 Markdown, 29 images, 3 JSON, `.gitignore`); every module, command, migration and script was reviewed. Findings: [AUDIT-6.0.0.md](AUDIT-6.0.0.md). |
| 2 | Unreadable or excluded files listed with reasons | DONE | Nothing was unreadable. The 29 images (19 PNG, 10 JPG) are artwork: checked for embedded metadata (none found), not reviewed as code. The archive held no database, `.env`, logs or `node_modules`, so no live data was available or touched. |
| 3 | Audit and feature-preservation matrix complete | DONE | [AUDIT-6.0.0.md](AUDIT-6.0.0.md) and [FEATURE-MATRIX-6.0.0.md](FEATURE-MATRIX-6.0.0.md). Command surface compared by script: 30 commands and 165 subcommands in 5.4.1, 35 and 204 in 6.0, none missing. |
| 4 | Architecture substantially re-engineered | IMPLEMENTED AND TESTED | Kernel with explicit module manifests (35), a platform core (router, confirmation sessions, claims, scheduler, event hub, settings), one policy matrix, a panel reconciler with a privacy validator, and a token-based design system ([ARCHITECTURE.md](ARCHITECTURE.md)). The 5.x `src/events/index.js` and `src/systems/index.js` are gone (static gate). `platform.test.js` (16 tests), runtime gate. |
| 5 | No duplicate or conflicting active implementations | IMPLEMENTED AND TESTED | One router, one event hub, one scheduler, one policy matrix, one reconciler, one privacy validator: the ticket archive check, panels and control center all call `panels/privacy.js`. The runtime gate fails on duplicate routes. |
| 6 | No duplicate listener or scheduler registration | IMPLEMENTED AND TESTED | The kernel attaches `ClientReady` (once), `InteractionCreate`, `Error` and `Warn`; module subscriptions go through the event hub, which attaches one discord.js listener per event; the scheduler has one timer. AutoMod's in-memory sweeper now starts on first use rather than when the file is loaded. Event hub and scheduler tests in `platform.test.js`. |
| 7 | Command loading and registration verified | IMPLEMENTED, LIVE TEST REQUIRED | Loading: the runtime gate loads all 35 commands and checks them against Discord's limits and the policy matrix (`policies.test.js`). Registration: publishing, read-back and the `command_sync_runs` record are implemented but need Discord (L1). |
| 8 | Interaction routing centralized and tested | IMPLEMENTED AND TESTED | `core/interactions.js` routes every `e3:` custom ID. `platform.test.js`: the route policy runs before the handler and IDs never authorize. `policies.test.js`: every route declares a valid policy or is a reviewed exception. Runtime gate: all 82 custom IDs written in the source (builder calls and plain text) have routes. |

## Design and panels

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 9 | New visual system implemented | IMPLEMENTED AND TESTED | `src/ui/` (tokens, components, layouts, presentation, text). `renderer.test.js` (6): every panel within Components V2 limits, sentence case, no decorative numbering or emoji, one image at most, banners opt-in; also the `reworkDesign`, `erebusTheme` and `premiumQuality` tests. Appearance in a Discord client: L4. |
| 10 | Shared renderer used by all major modules | IMPLEMENTED AND TESTED | Panels, the control center, notices, command replies, ticket messages, staff cards, published reviews and welcome messages are built from `src/ui/` layouts; embed replies are converted by `ui/presentation.js`. Logs, direct messages, application review messages and community posts (polls, suggestions, starboard, announcements) use the shared embed builder in `services/embeds.js`, with the same tokens and sentence case. The only embed built anywhere else is the 5.x review layout, kept so that a review posted by 5.4.1 keeps its layout when it is decided. `simulatedFlows.test.js` (reviews, welcome), `setupPolicy.test.js`, `renderer.test.js`. Live: L14, L15. |
| 11 | Major panels redesigned, not merely recoloured | IMPLEMENTED, LIVE TEST REQUIRED | The 11 permanent panels are Components V2 layouts in `panels/definitions.js` (sections, separators, at most one image) replacing the 5.x embeds, and the reconciler replaces old embed messages in place (`panelsReconcile.test.js`). How they look in a real client: L4. |
| 12 | Message designer works as documented | IMPLEMENTED AND TESTED | `/template` create, edit, preview, duplicate, placeholders, validation, publish, update in place, re-post deleted copies and per-copy status, in `features6.test.js` against the simulated server. Real posting: L7. |
| 13 | Existing managed messages updated in place | IMPLEMENTED AND TESTED | `panelsReconcile.test.js`: a 5.4.1 panel is edited in place with no duplicate. `features6.test.js`: template copies are edited in place. Live: L4, L7. |
| 14 | Design or renderer version changes trigger reconciliation | IMPLEMENTED AND TESTED | The panel hash covers the design, renderer and definition versions; `renderer.test.js` shows each one changes it, and `panelsReconcile.test.js` shows a stale panel is edited and read back. |
| 15 | Hash changes detected | IMPLEMENTED AND TESTED | `panelsReconcile.test.js` (content change) and `renderer.test.js`. |
| 16 | Duplicate panel creation prevented | IMPLEMENTED AND TESTED | Panels are edited, not re-posted; a post happens only when the message is gone and repair was requested, with a nonce; a second sync of the same panel is refused while one runs; `audit()` reports duplicates. `panelsReconcile.test.js`. |
| 17 | Deleted messages have a safe recovery path | IMPLEMENTED AND TESTED | A deleted panel is reported (`MESSAGE_DELETED`) and re-posted only by `/panels repair`; a deleted template copy is reported and re-posted only with `/template update repost-deleted:true`. `panelsReconcile.test.js`, `features6.test.js`. |
| 18 | Privacy checks enforced, exact failures reported | IMPLEMENTED AND TESTED | `panels/privacy.js` returns a reason code and the role or member for each problem. `platform.test.js` covers every code and the legitimate readers; staff and archive panels are refused in public channels (`panelsReconcile`, `featurePanels`). Real permission data: L5. |

## Data and configuration

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 19 | Existing database data preserved | IMPLEMENTED AND TESTED | `migration025.test.js`: a 5.4.1-schema database with data keeps every row and value. Round trip with the 5.4.1 release code (5.4.1 → 6.0 → 5.4.1 → 6.0 on one file): no table lost rows at any step; `quick_check` and `foreign_key_check` clean each time. Your own database has not been upgraded yet: L0. |
| 20 | Database backed up before migration testing | DONE | No production database was supplied, so none was opened or changed; every test database is synthetic. The upgrade itself writes a verified backup before migrating (`migration025.test.js`; the round trip wrote `erebus-pre-migration-025_platform_foundation-<time>.db`). |
| 21 | Versioned migrations implemented | IMPLEMENTED AND TESTED | Migrations 001–025, append-only, recorded in `migrations`. A second run changes nothing and an interrupted upgrade resumes (`migration025.test.js`); the runtime gate applies all 25 to an empty database. |
| 22 | Migration tests pass against an old database copy | IMPLEMENTED AND TESTED | `migration025.test.js` (4 tests); the round trip used a database created and written by the 5.4.1 code itself. |
| 23 | Startup does not overwrite settings with defaults | IMPLEMENTED AND TESTED | Missing settings return a default that is never written. The only start-up write to settings is the one-time role conversion, which adds role IDs to the existing lists and removes none (`authz.test.js`). Settings are identical after the upgrade (`migration025.test.js`). |
| 24 | Environment variables compatible, changes documented | IMPLEMENTED AND TESTED | Every 5.4.1 variable keeps its meaning, including the `DISCORD_TOKEN` and `BOT_TOKEN` aliases (`configSecurity`, `core` tests). New optional variables are listed in `.env.example` and [CONFIGURATION-AND-HOSTING.md](CONFIGURATION-AND-HOSTING.md). |
| 25 | Backup and rollback procedures verified and documented | IMPLEMENTED AND TESTED | Procedure: [UPGRADE-AND-RECOVERY.md](UPGRADE-AND-RECOVERY.md). Verified: the pre-migration backup (`migration025.test.js`); in the round trip, 5.4.1's own migration runner, case, settings and lock code worked on the upgraded file, and returning to 6.0 kept both releases' data, including 6.0 role mappings made before the rollback. |

## Authorization and server safety

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 26 | EREBUS owner authorization works | IMPLEMENTED AND TESTED | Bot owners come from `DISCORD_OWNER_IDS` or the application's owner or team; the server owner is Owner in their own server; Owner roles are saved by ID (`authz.test.js`, 12 tests). Owner-only actions refuse Administrators (`features6.test.js`, `policies.test.js`). Reading the application owner from Discord: L2. |
| 27 | Bot owner and server owner are distinct | IMPLEMENTED AND TESTED | `authz.test.js`: a server owner is Owner in their own server only and never a bot owner. |
| 28 | Administrators cannot bypass owner-only controls | IMPLEMENTED AND TESTED | Discord's Administrator permission grants no tier on its own, and the Administrator tier cannot pass an Owner policy (`authz.test.js`, `policies.test.js`); restore Apply refuses an Administrator (`features6.test.js`); setup apply requires Owner. |
| 29 | Every sensitive component interaction rechecks authorization | IMPLEMENTED AND TESTED | 21 routes declare a policy that the router checks before the handler. The other 67 are public panel controls or check access in their handlers (ticket context and staff, review tier, Staff tier, the preview's operator, a confirmation session, the voice channel's owner, role panel eligibility); `policies.test.js` lists and reviews them and fails on any new route nobody reviewed. Fixed in this pass: submitting the template form now rechecks the Administrator floor. |
| 30 | Bot and actor permissions validated | IMPLEMENTED AND TESTED | Moderation checks the actor's tier and both role hierarchies before acting (`moderation.test.js`); the privacy validator reports what EREBUS cannot do (`BOT_CANNOT_*`); panel and template syncs classify Discord's permission errors (`panelsReconcile`, `features6`). Real permission errors: L6. |
| 31 | Role hierarchy and target protections tested | IMPLEMENTED AND TESTED | `moderation.test.js` (exemptions, hierarchy guards), `authz.test.js` (who may assign which tier), `rolePolicy` (8) and `roleIcons` (4) tests. Role panels: item 38. |
| 32 | Existing categories, channels, roles and overwrites protected | IMPLEMENTED AND TESTED | Setup reruns keep manual permission edits and journal skipped overwrites, and repairs keep participant overwrites (`setupPolicy.test.js`); staff access is granted through role overwrites (`channelAccess` tests); backup restore only adds (`backupModel`). |
| 33 | Setup is preview-first and idempotent | IMPLEMENTED AND TESTED | `/setup all` stores a preview that only the Owner who requested it can apply, once, before it expires; reruns are safe (`setupPolicy` 32 tests, `setupPreviewLimits`, `setupRunJournalMigration`, `setupTicketEntryAndRepair`). |
| 34 | No unapproved live structural or permission changes made | DONE | No Discord connection was made and no token was used during the rebuild. In production, 6.0 changes channels, roles and permissions only through owner-approved previews and its own features (tickets, temporary voice, panic mode). At start it edits only messages it posted itself and resumes its own scheduled work. |

## Functional systems

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 35 | Moderation uses persistent cases and real outcomes | IMPLEMENTED AND TESTED | Each action opens a pending case, then records `applied` with Discord's reference or `failed` with Discord's reason, in one transaction with its `case_events` row (`moderation.test.js`, 10 tests). Live: L6. |
| 36 | Automod configurable, explainable and tested | IMPLEMENTED AND TESTED | Rules are per-server settings; `detect()` is a pure function per rule; each action records an incident with the rule and reason, a log entry and, for warn or timeout, a case (`automod.test.js`, 12 tests). |
| 37 | Security monitoring within observable Discord signals | IMPLEMENTED AND TESTED | Anti-raid on member joins; anti-nuke from audit-log entries for bans, kicks and channel and role changes, with trusted users; panic and recover through confirmation sessions. `simulatedFlows.test.js` (3), through the event hub: the dangerous-permission check on real discord.js permission sets; a burst of joins opens one raid incident, alerts the security log and quarantines the new accounts; destructive actions are attributed through the audit log (nobody is blamed without an entry) and contained at the threshold, while the server owner and trusted users are left alone. Thresholds persist (`engagement.test.js`). Audit-log timing on a real server: L10. |
| 38 | Role panels persistent, enforce eligibility and hierarchy | IMPLEMENTED AND TESTED | Panels and options are stored (`role_menus`, `role_menu_options`). Managed roles, roles not below EREBUS, the Member role, roles with an access tier and roles with moderation or administration permissions are refused with the reason; definitions are validated before anything is saved; the required role, the panel's limit and each role's safety are checked again on every use. `simulatedFlows.test.js` (6, through the real router): eligibility, validation, posting and in-place edits, toggling within the limit, single-choice and add-only panels, re-checks. Temporary roles follow the same rules (1 test). Live: L9. |
| 39 | Tickets support the required lifecycle | IMPLEMENTED AND TESTED | Open by type with intake, claim, priority, participants, notes, close requests from staff or members, transcript-first close, inactivity, archive (`ticketLifecycle`, `ticketCloseRequestCommand` 11, `ticketInactivity` 6, `supportWorkflowSecurity`, `setupTicketEntryAndRepair` and the ticket migration tests). Live: L8. |
| 40 | Transcripts stored and delivered before deletion | IMPLEMENTED AND TESTED | Closing checks the archive's privacy, saves the transcript, posts it to the archive with the HTML file and records the receipt; only then is the channel deleted (`setupPolicy.test.js`: channels are not deleted before the archive confirms delivery). |
| 41 | Transcript failure leaves the ticket recoverable | IMPLEMENTED AND TESTED | On any failure the provisional archive message is removed, the close is abandoned with a retry time and the ticket stays open (`setupPolicy`, `ticketCloseRequestCommand` tests). A ticket over 10,000 messages is refused and stays open. |
| 42 | Applications, reports and appeals persist submissions and decisions | IMPLEMENTED AND TESTED | Applications and appeals are rows in `applications` with their status, and every decision is written to `application_events` (new in 6.0). Reports are private tickets in the report queue, with the ticket's history. `simulatedFlows.test.js` (5) drives each submission from the form to the decision through the router: the review message with its decision buttons, the queue limit, a delivery failure recorded and the member told, the form's tier enforced, one decision only, the applicant's direct message, follow-up role safety, and appeals linked to the case they name. Review access: `supportWorkflowSecurity`. Live: L15. |
| 43 | Logging destinations independently configurable | IMPLEMENTED AND TESTED | One setting per log kind (`logging.<kind>`) with `logging.default` as the fallback; message logs need their own channel, as in 5.4.1; the control center lists missing or unusable destinations (`logging.validateDestinations`). `simulatedFlows.test.js` (2): events reach their own or the default destination through the event hub; deleted channels, missing permissions and log channels everyone can read are reported. Live: L14. |
| 44 | Onboarding and verification flows persistent | IMPLEMENTED AND TESTED | The automatic Member role and welcome messages are server settings applied on join. `simulatedFlows.test.js` (2), through the event hub: a new member gets the Member role and one welcome card that mentions only them, with names escaped; unsafe setups are refused with the reason, and a failed welcome can be retried. Also `setupPolicy.test.js` and `channelAccess.test.js`. The 5.x verification panel stays retired and its old buttons still answer. Live: L14. |
| 45 | Community systems available or replaced | IMPLEMENTED AND TESTED | No 5.4.1 command or subcommand is missing (script comparison). Giveaways, polls, suggestions, reminders, leveling, starboard, custom commands and automations are covered by `engagement.test.js`; see the feature matrix. |
| 46 | Vouch star ratings real and persistent | IMPLEMENTED AND TESTED | `ratings` (3), `vouchFlow` (5), the vouch migration tests, and `simulatedFlows` (a review submitted, approved, published and counted in the browse view). |
| 47 | Every shipped button, select and modal has a working handler | IMPLEMENTED AND TESTED | Runtime gate: every control on every panel and control center page has a route, and all 82 custom IDs in the source are routed. `policies.test.js` reviews all 88 routes. |

## Operations and quality

| # | Requirement | Status | Evidence |
| --- | --- | --- | --- |
| 48 | Bot starts on the verified Node.js runtime | IMPLEMENTED, LIVE TEST REQUIRED | On Node.js 24.14.1 the full suite, both gates and `npm run health` pass (database, migrations, integrity, 35 modules, 35 commands, 88 routes, 10 job kinds); health stops only on the missing token, as intended. Gateway login and the host's Node.js 24.23.0 were not tried. See open items. |
| 49 | Respects memory, CPU and storage constraints | IMPLEMENTED, LIVE TEST REQUIRED | After loading every module, applying all migrations and rendering every panel, the process uses 98.0 MB resident (25 MB heap), with no gateway connection. The message cache is bounded (100 per channel, swept after 6 hours); transcripts are fetched 100 messages at a time without caching and capped at 10,000; one database connection per process; the scheduler takes at most 25 jobs per tick. Not measured under a live gateway on a 256 MB host. See open items. |
| 50 | Background work bounded and restart-safe | IMPLEMENTED AND TESTED | Jobs are stored in SQLite, claimed before running, retried with backoff and failed after 5 attempts; jobs left running by a crash are reset at start; claims carry their own expiry (`platform.test.js`). |
| 51 | Rate-limit handling appropriate to the library | IMPLEMENTED, LIVE TEST REQUIRED | discord.js 14.28.1 queues requests per route and waits out 429 responses. EREBUS does bulk work one item at a time: panel sync under a claim, nickname batches with a pause between members and saved progress. Not exercised against Discord's limits. See open items. |
| 52 | Automated tests pass | IMPLEMENTED AND TESTED | `npm test`: 315 tests, 315 passed, 0 failed ([TEST-REPORT-6.0.0.md](TEST-REPORT-6.0.0.md)). |
| 53 | Syntax, build and type checks pass | DONE | Static gate: 202 JavaScript files syntax-checked, local imports resolved, descriptions within limits, no personal paths, mail addresses or token-shaped strings. Runtime gate passed. No type checker applies: the project is plain JavaScript. |
| 54 | Live limitations separated from automated results | DONE | This checklist (status column, open items, live steps) and "What is simulated" in the test report. |
| 55 | Documentation matches the implementation | DONE | Every command reference in the docs and the source was checked by script against the registered command tree (none unknown); the counts come from the gates. Corrections made during this check are listed in the audit report. |
| 56 | The ZIP contains all required files | DONE | `EREBUS-6.0.0.zip` holds 293 files: source, tests, scripts, assets, `.env.example`, `package-lock.json` and every document listed in the README. Required entries were checked by script. |
| 57 | The ZIP was reopened, listed and checked | DONE | Reopened and listed, then extracted into an empty folder, where `npm ci` installed the locked dependencies and `npm test` (315 of 315 passed) and `npm run build` passed. It contains no `node_modules`, database, `.env`, logs or backups. |
| 58 | No fake credentials, placeholder features or misleading claims | DONE | `.env.example` holds empty values only. No TODO, FIXME or unfinished-feature text in the code (the store's "Coming soon" is a product status a seller can choose). Every file in the ZIP was scanned for personal data. Each status here rests on the evidence shown. |

## Open items

**7 — Command registration.** Reason: publishing and reading back commands
needs the bot token and Discord. Impact: a command Discord rejects would be
missing from the picker; EREBUS logs the difference and `/diagnostics
commands` shows it. Next action: L1.

**11 — Panel appearance.** Reason: how Discord clients draw the panels cannot
be checked here; structure and limits are tested. Impact: any problem would
be visual (spacing, wrapping on mobile). Next action: L4.

**48 — Start on the host.** Reason: no token and no access to the host.
Impact: a host-specific problem (paths, file permissions, Node.js 24.23.0)
would appear at first start; `npm run health` on the host catches most of them
first. Next action: L0.

**49 — Memory on the host.** Reason: gateway caches grow with the server's
size and activity, which can only be measured live. Impact: on a very large
server the member cache could approach the 256 MB limit. Next action: L13.

**51 — Rate limits.** Reason: real limits apply only against Discord. Impact:
bulk work (the first panel sync, nickname batches, setup) takes longer when
limited; discord.js waits rather than failing. Next action: watch the logs
during L4 and L8.

## Live test procedure

Run these after upgrading: on a test server first if you have one.

| Step | Do | Expect |
| --- | --- | --- |
| L0 | Upgrade as in [UPGRADE-AND-RECOVERY.md](UPGRADE-AND-RECOVERY.md); run `npm run health` on the host | `migrations applied this run: 025_platform_foundation`, `integrity: ok`, a pre-migration backup in the backups folder |
| L1 | Start, then run `/diagnostics commands` | 35 published and 35 registered, no differences. `/control` and `/setup` appear only for members with Discord's Administrator permission unless you allow others in Server Settings → Integrations |
| L2 | `/access explain` for a bot owner, the server owner, a member with Discord's Administrator permission and a mapped Moderator | Owner; Owner (this server); the tier of their mapped roles; Moderator — each with its reason |
| L3 | `/access list` | 5.x roles converted once, including roles that carried Discord's Administrator permission; unmap any you do not want with `/access unmap` |
| L4 | `/panels status`, then open each panel channel | Every panel current or updated; the old message shows the new design and there is no second copy; another `/panels sync` reports current |
| L5 | `/panels status` for the staff and archive panels; then make a staff channel public for a moment | Accepted while private; when public, the refusal names `@everyone` and the reason |
| L6 | Warn and time out a test account; try to ban a member above EREBUS's role; `/moderation case` | Cases applied; the ban recorded as failed with Discord's reason, and the reply says nothing changed |
| L7 | `/template create` using `{server}`, `{member_count}`, `{owner}`; preview; publish to two channels; edit; `/template update`; delete one copy in Discord; update again, then with `repost-deleted:true` | Both copies edited in place; the deleted copy reported, then posted again |
| L8 | Open, claim and close a ticket; repeat with the archive channel made public | Transcript in the archive before the channel is deleted; with a public archive the ticket stays open and the reason is shown |
| L9 | `/rolepanel create` without a role limit; `/rolepanel add` a role above EREBUS, then a normal role; `/rolepanel publish`; pick and clear roles; create a second panel with a required role | The panel is created; the high role is refused with its reason; picks are applied and removed; members without the required role are refused |
| L10 | In a test server, exceed a security threshold with an untrusted test account; then `/security panic` and `/security recover` | Incident recorded and contained; lockdown and recovery report every channel |
| L11 | `/backup create`, then `/backup restore`; press Cancel; restore again and Apply as the owner; try Apply from an Administrator account | Cancel changes nothing; Apply restores additively; the Administrator is refused |
| L12 | `/control` as the owner: open every page and change one setting; try the same screen from another account; wait 30 minutes | Pages load and the setting is saved; the other account is refused; the screen expires |
| L13 | After 24 hours: `/diagnostics overview` and the logs | Memory well below 256 MB; no repeated errors; note any rate-limit warnings |
| L14 | Join with a test account; delete and edit a message in a logged channel | Member role applied and one welcome card that mentions only the new account; the delete and the edit logged in the configured channel |
| L15 | Submit a review from the review panel and approve it in the review channel; approve or decline a review that 5.4.1 posted before the upgrade; submit an application and approve it, with a follow-up role set | New reviews appear as cards; the 5.4.1 review keeps its layout and loses its buttons; the application's review message shows the decision and the role given, and the applicant gets a direct message |
