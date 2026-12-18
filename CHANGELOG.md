# Changelog

## 6.0.0 — platform rebuild

Upgrade notes: [docs/UPGRADE-AND-RECOVERY.md](docs/UPGRADE-AND-RECOVERY.md). Full notes: [docs/RELEASE-NOTES-6.0.0.md](docs/RELEASE-NOTES-6.0.0.md).

### Fixed
- All 35 commands are published, validated first and read back after; 5.4.1 published only 24 of its 30 (`/automation`, `/config`, `/custom`, `/server`, `/starboard` and `/voice` were never registered).
- Panels are reconciled on a hash of their content, design version and renderer version, edited in place and read back; 5.4.1 compared only a version number and could report "ok" while the old design stayed posted.
- Private staff and archive channels pass the privacy check, including EREBUS's own role and owner roles; every refusal names the role or member and the reason.
- Moderation actions are recorded as failed, with Discord's reason, when Discord refuses them; reason edits keep their history.
- A short lock no longer removes a longer one held elsewhere; jobs left running by a crash resume at start.
- Server owners are owners of their own server only, never global bot owners.
- Backup restore is applied through an Owner-only confirmation bound to the person, the server and the backup; in 5.4.1 the Apply button accepted Administrators and read the backup from the button.

### Added
- Owner control center (`/control`, 32 pages), access by role ID (`/access`), diagnostics (`/diagnostics`), message templates (`/template`), role panels (`/rolepanel`), temporary roles (`/temprole`).
- `/moderation` void, unwarn, profile, lock, unlock, slowmode, nick, softban; escalation once per threshold with exempt roles; `/panels status`; anti-nuke trusted users (`/security trust-add`, `trust-remove`, `trust-list`).
- Kernel with module manifests, central interaction router with route policies, confirmation sessions, a restart-safe scheduler, an event hub, a panel reconciler with a deployment journal, and migration 025 (additive only, verified backup first).

### Changed
- Access comes from role IDs only. Roles that had access in 5.4.1 — by name, or through Discord's Administrator permission — are converted once per server at first start, recorded in the audit log.
- New design system: graphite surfaces, distinct status colours, sentence-case headings, no decorative numbering or emoji, one image at most, banners opt-in. Reviews and welcome messages are cards too; reviews posted by 5.4.1 keep their layout.
- The gateway message cache keeps at most 100 messages per channel for at most six hours.
- `/help` lists only the commands the person can use.

## 5.4.1 — owner authorization compatibility hotfix
- Restored `/setup all` and setup approval access for the configured EREBUS application owner and the explicit EREBUS Owner role.
- Kept ordinary Administrator accounts outside the owner-only setup and staff-access approval path.
- Kept the existing setup preview, apply confirmation, database, role/channel policies, ticket closure workflow, and environment configuration unchanged.


## 5.4.0

- Added member closure requests with queue-scoped approval and persistent request history. The staff proposal in `/request close` continues to work.
- Shared transcript-first closure across staff, member-approved, and automatic paths. Persisted archive receipt, retry, pause, and recovery information.
- Added owner-reviewed staff access diagnostics and exact channel bindings. Separated archive access from shared staff roles.
- Updated shared panel and embed rendering, managed message reconciliation, help, stale-control feedback, and credential redaction.
- Added an offline runtime build check and an additive migration for existing ticket data.

## 5.3.6 — staff-requested ticket closure
- Added `/request close`; the ticket opener or an invited participant can accept closure or keep the ticket open.
- Closure requests are posted inside the ticket, notify only the opener, and never ping staff/moderator roles.
- Accepted requests use the transcript-first archive and close workflow; declined requests leave the ticket open.
- Retired the closure-request button from ticket panels and reconcile existing open panels at startup.


## 5.3.4 — corrected staff role-based access
- Removed EREBUS-managed per-member channel denies; legacy snapshots are restored where the current overwrite still matches the recorded EREBUS state.
- Staff access is now granted through role overwrites so adding a member to Erebus | Support, Moderator, or Staff Manager automatically grants the configured channel access.
- Staff can view Main and Assistance/Support category content, all active ticket queues, and staff chat.
- Staff can post in General, Party Up, all ordinary community voice/stage-channel text chats, active ticket channels, and staff chat; public information panels remain read-only.
- Existing unsynced active ticket channels receive explicit staff-role access during setup reconciliation.
- New public panels are read-only to staff by default; private staff-center/review/archive channels receive role-specific access.


## 5.3.3 — scoped staff access, ticket lifecycle and transparent role icons
- Added member-specific staff channel restrictions and Inner Circle ticket/staff-chat access.
- Added role-specific command authorization for Support, Staff Manager and Moderator.
- Added member-requested ticket closure with a staff notification and cancellation.
- Changed default ticket inactivity to a 23-hour warning and close after one more hour (24 hours total).
- Replaced all 16 role icons with transparent white glyphs and reworked Moderator icon.

## 5.3.2 — custom role icon automation
- Added the custom role-icon map and `/setup all` upload workflow.

## 5.3.5 — Recent member nickname batch
- Added `/rename all`, `/rename status`, and `/rename restore`.
- Added unique short lowercase gamer-style handle generation, preview confirmation, durable progress, restore snapshots, and audit logging.
- Excludes Discord bot accounts, configured quarantine members, staff, guild owner, and unmanageable roles.

## 6.0.2 — Website event bridge and role-icon completion

- Added an authenticated website-to-Discord event inbox bridge for verified SellAuth webhook events.
- Added an additive migration for idempotent Discord-side event intake and notification state.
- Staff alerts are monochrome and review-only; payment state, entitlements, customer roles, and Synthetic fulfillment are not automatically changed.
- Added strict field allowlisting so raw webhook payloads and sensitive customer/license data are not retained by the bot.
- Completed the matching transparent white 64×64 role-icon mappings for Synthetic Owner and Partner in the existing EREBUS icon set.
- Preserved the existing command and module surface; no Discord server structure changes are performed.


## 6.0.3 — Ticket recovery and panel integrity

- Ticket close recovery no longer reopens a ticket while an archive message may remain in the private archive. A provisional transcript receipt is persisted independently when final receipt recording fails; failed archive cleanup retains the closing lock for recovery rather than risking duplicate transcripts.
- Restart recovery distinguishes a confirmed-deleted archive message from an inaccessible or temporarily unavailable archive, preserving uncertain closes for retry.
- Legacy ticket closure request controls now perform the underlying request/cancel workflow rather than returning command-only instructions.
- Open ticket session panels are reconciled against the complete desired component payload, so releases refresh stale panels and live data changes are detected without message-text heuristics.
- Managed panel verification now compares the full canonical component tree after Discord read-back. A mismatch is retryable and is not recorded as a successful deployment.
- Panel diagnostics now fetch and inspect the actual bound Discord message; deleted, foreign, or stale panel messages are no longer reported current based only on stored hashes.
- The shared design tokens and all permanent panels were bumped to 6.0.3 and use strict grayscale accents (equal RGB channels; no blue-tinted silver).
- Added focused component fingerprint tests.

Verification: `node scripts/checkProject.js` passed (211 JavaScript files syntax-checked and local imports resolved). Focused ticket/panel/migration/platform/theme tests passed (22/22). Full `npm test` discovered 190 tests: 156 passed and 34 test-file processes could not load missing `discord.js` because dependency installation timed out and the package registry could not be reached. No live Discord server was available for runtime verification.


## 6.0.4

- Fixed staff-to-customer ticket closure requests, removed pings, added inactivity confirmation and the 24h + 12h policy, and added explicit archive-member allowlisting.
