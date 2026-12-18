# EREBUS source audit and preservation inventory

## Archive selection

Ten uploaded ZIP snapshots were compared. `erebus-v3_8.zip` is the newest 3.x project snapshot (version 3.8.0) and is the base for this release. It contains the broadest integrated 3.x system set and the existing EREBUS monochrome mark and nebula banner assets.

Other uploaded snapshots include an older 2.x architecture with additional standalone code, including legacy invitation, statistics, onboarding, embed-builder and backup files. Those modules use incompatible database helpers, settings keys and handler patterns. They were reviewed as reference material but were not copied wholesale: directly transplanting them would create conflicting persistence paths and risk overwriting live server configuration. The old archive's local environment file was not used or copied.

## Baseline findings

The 3.8.0 baseline contained these existing systems and was retained as the starting point:

- Core configuration and token resolution, database connection, migrations, command registry, event wiring, interaction routing and scheduler.
- Managed channel panels with one saved message per guild/panel and edit-in-place reconciliation.
- Moderation cases, warnings, timeouts, bans/kicks, temporary punishment scheduling and warning escalation.
- AutoMod rules, exemptions, allowlists and configurable actions.
- Anti-raid, anti-nuke, quarantine, security incidents and panic/recovery.
- Tickets, applications, reports, suggestions, vouches, polls, clips, giveaways and announcements.
- Verification, welcome/goodbye, self-assignable roles, leveling, starboard, reminders, temporary voice, automation and custom commands.

The baseline also had a broad 24-section control center whose sections were mostly informational; its old panel rendering did not provide the requested premium administration experience. Component actions lacked a consistent authorization re-check across the entire control surface. The existing ticket flow lacked persistent header-message identity, priority and participant controls, and reliable transcript-before-close behavior.

The 3.8.0 database snapshot had seven schema migrations and 44 tables total: 43 application tables plus the migration tracking table. The project source did not contain live guild configuration records that needed to be merged from the supplied database file.

## Current implementation inventory (4.2)

| Area | Current state | Preservation / upgrade notes |
| --- | --- | --- |
| Existing command collection | Preserved | Existing command files remain; `/backup` was added. |
| Existing gateway events | Preserved | One event wiring module remains the source of gateway listeners. |
| Existing DB tables/data | Preserved | Only append-only migrations were added; no table drop/reset was introduced. |
| Existing moderation | Preserved, presentation updated | Existing case and action paths retained. Live moderation not exercised. |
| AutoMod | Preserved, settings shown in control center | Underlying message event already honours the module toggle. Live Discord detection not exercised. |
| Anti-raid / anti-nuke / panic | Preserved, control actions re-authorized | Existing snapshot-based lockdown/recovery retained. Live security tests still required. |
| Managed member panels | Rebuilt | Nine permanent panels now use the shared Components V2 monochrome renderer; stored message is edited in place. |
| Control center | Rebuilt | Private, navigable Components V2 sections with live counts, resource selectors, permission review and diagnostics. Non-implemented sections are labelled. |
| Authorization | Strengthened | Every `ctrl` panel action now rechecks admin level when invoked. Existing granular command/system checks retained. |
| Design system | Rebuilt | Shared palette, formatting rules, Components V2 composition and classic embed templates for logs/one-offs. |
| Server structure audit | Added | Read-only role/channel counts, dangerous permission scan, duplicate names, bot permission gaps and configuration recommendations. |
| Permission matrix | Added (audit) | Shows EREBUS access levels and roles with sensitive native permissions; not a full arbitrary per-module ACL editor. |
| Ticket workspace | Expanded | Persistent message ID, claim/unclaim, priority, internal notes, add/remove participants, close/reopen, transcript generation and audit metadata. |
| Ticket transcript lifecycle | Repaired | Transcript is attempted before channel permissions/status are changed; a failed transcript is reported instead of claiming success. |
| In-Discord server backups | Added (safe additive scope) | Snapshot, checksum verification, listing, preview, restore confirmation and history. Never overwrites/deletes live items; strips sensitive permissions from recreated roles and channel grants. |
| Database migrations | Added | Migrations `008_ticket_controls` and `009_server_backups` add ticket metadata and backup history; `010_vouch_stars_and_drafts` adds non-destructive star-rating storage; `011_ticket_intake` adds ticket intake details. |
| Diagnostics | Expanded | Reports actual DB driver/table count, command/interaction registry counts, jobs and permission gaps. |

## Verification boundaries

- All JavaScript source files pass `node --check`.
- Seven dependency-independent test files pass 18/18 assertions, including Components V2 payload/model tests, server audit tests, backup planning, ticket close transitions, vouch ratings, and ticket-intake migration preservation.
- Migrations 001–011 were applied to a fresh in-memory SQLite database and `PRAGMA integrity_check` returned `ok`.
- Migrations 008–011 were applied to a temporary copy of the supplied 3.8 database; its integrity check returned `ok` and the resulting database contained 47 tables total (46 application tables plus the migration tracking table). The original file was not changed.
- Discord.js-dependent test files could not load in the build environment because the environment had no installed `discord.js` package and npm registry access failed. This is an environment limitation, not a passing test result.
- No operation was run against a live Discord server. Do not mark any remote Discord API feature as live-tested.


## 4.2 customer workflow update

- Migration `011_ticket_intake` adds a nullable details field without changing existing ticket records.
- Clips: one-click button, video-upload modal, caption and game/category fields; `/upload` retained.
- Vouches: private member picker, staff-role verification, star selection and written review; legacy reviews remain unrated.
- Tickets: intake modal for category/subject/details/reference, confirmation-first transcript-before-delete lifecycle, atomic close lock, restart recovery and post-deletion transcript retrieval.
- Welcome: monochrome nebula banner, member metadata and one-tap Rules/Roles/Support navigation buttons.
- Permanent panel definitions now carry version 3 and sync against their stored message IDs.


## 4.4.2 setup reliability patch

- Setup plan now persists the administrator and payment role groups consumed by the preview/apply flow; defensive normalisation prevents missing optional role groups and arrays from crashing older saved plans.
- Setup runs have a durable event journal and `/setup audit` readout for started operations, recorded changes, warnings and errors.
- Root startup loader reports version 4.4.2 and is the `npm start` entrypoint.

## 4.4.3 setup preview fix
- The setup preview now fits within Discord's 10-child container limit while preserving its missing-destination and safety-boundary details.
- Added regression tests for a seven-section setup card with apply/cancel controls and footer.
- `/setup audit` remains read-only and was confirmed to report the preceding `preview_failed` run with zero recorded applied operations.


## 4.4.4 feature expansion

- Added `rules` and `purchase` permanent panels. Rule text and purchase state, description and HTTPS URL are stored in the existing guild settings table.
- Added purchase state machine values: `available`, `temporarily_down`, `maintenance`, `coming_soon`, `sold_out`. Only `available` with a validated HTTPS URL exposes an external purchase button.
- Vouch panel now reports approved-review metrics and recent reviewers, with a separate browse view. Individual vouch posts are branded embeds using `assets/banners/reviews.jpg`.
- Added separate published message pointers for vouches when private staff review and public publication channels differ. Migration `015_vouch_publication` only adds columns and an index; it does not delete or rewrite existing vouch content.
- Added `ticketTranscripts` panel and transcript history index. The panel destination is the same setting used by ticket-close archival and must be private to configured staff.
- Added `/staff` commands for dashboard, private panel publication, member lookup, ticket queue, paginated saved transcripts, pending review queues, confidential member notes and recent EREBUS audit events.
- Staff and transcript panels are rejected unless @everyone is denied View Channel and at least one configured staff/admin role is allowed to view the channel. Transcript close delivery uses the same privacy check.
- Existing monochrome cosmic banners in `assets/banners/` are reused for the new panels: Information for Rules, Partnerships for Purchases, Reviews for Vouches, Support for the transcript archive and Member for Staff.
- `/panels`, `/rules`, `/purchase` and `/staff` are now included in the published slash-command set.

## 4.4.5 updates

- Effective staff role detection is additive for Staff, Support, Helper and Moderator names, with moderator-level actions separated from staff-level workflows and explicit role exclusions available to admins.
- Setup now reconciles role-specific read/write/view overwrites in matched information, private staff and private payment channels; manual or uncertain permission changes are preserved and surfaced in the audit.
- Warning colors are monochrome, the staff fallback dashboard/queue screens use full-width EREBUS artwork, and join welcomes contain only one controlled mention.
- Panel definitions are version-bumped to refresh existing managed messages in place.


## 4.4.6 current-release audit

- Shared authorization now resolves cached GuildMember objects and raw Discord interaction-member role arrays against the current guild. Recognized Staff, Support and Helper roles receive staff-level access; Moderator/Mod roles receive moderator-level access; owner and Administrator remain higher tiers. Message-based restricted commands and AutoMod now pass guild context into the same resolver.
- Warning embeds and Components V2 status accents use the monochrome bone-white/silver palette. Panel cards use each section's existing original EREBUS artwork as a full-width media gallery at the top; the square top-right thumbnail is no longer used for panel cards.
- The welcome embed contains one allowed member ping. A `member.join` automation message targeting the same configured welcome channel is skipped while the built-in welcome module is enabled.
- `/setup all` includes configured panel destinations even where the channel name is custom. Public informational channels are read-only for non-staff roles, General and Party-Up remain chat-enabled, and private staff/payment channels remain restricted. Explicit conflicting role overwrites are reconciled.
- Setup reruns are journaled and idempotent. EREBUS restores a prior permission overwrite only when the current overwrite still matches the last state it applied; manual changes are preserved. It removes only empty ticket categories that are recorded as created by EREBUS. It does not bulk-delete regular server channels or roles.
- Panel bindings retain one managed message per key; when moved, the new panel is synced and the old managed message is removed when it remains accessible.
- Verification for this release: `npm run check` passed for 116 JavaScript files; 41/41 focused tests passed across role policy, Components V2, setup policy and feature panels. Full dependency-backed tests and live Discord behavior remain deployment-host checks.
