# EREBUS 6.0.0 — Test report

## Result

| Check | Result |
| --- | --- |
| `npm test` | **315 tests, 315 passed, 0 failed, 0 skipped** |
| `npm run check` (static gate) | passed: 202 JavaScript files syntax-checked, local imports resolved, descriptions within limits, no personal paths, mail addresses or token-shaped strings |
| Runtime gate (`npm run build`) | passed: 35 modules, 35 commands (all with policies), 88 routes, 10 job kinds, 11 panels within Components V2 limits, 82 custom IDs all routed, 25 migrations, 72 tables, `quick_check` and `foreign_key_check` clean |
| `npm run health` (scratch database, no token) | database, migrations, integrity, 35 modules, 35 commands, 88 routes, 10 job kinds and 15 gateway events reported; stops on the missing token, as intended |

Environment: Node.js 24.14.1, discord.js 14.28.1, Windows 11, `node:sqlite`.

For comparison, the 5.4.1 suite had 215 tests (all passing on the same
environment). Those files are kept; where 6.0 deliberately changed a rule
(explicit role IDs, parallel lanes, the new design system) the tests were
rewritten to the 6.0 rule rather than deleted, and they now hold 218 tests.
97 tests are new.

## What is simulated

Discord is never contacted by the tests. `tests/helpers/fakeDiscord.js` is
an in-memory server with real state: channels with permission overwrites;
roles with permissions and positions; members whose roles change, with
Discord's refusals for a role at or above EREBUS's highest role, a managed
role or a missing Manage Roles permission; direct messages, which a member can
close; audit-log entries; and messages that persist, change on edit (with
Discord's rules for Components V2 and attachments) and disappear on delete. It
can fail the next send, edit or fetch with a chosen Discord error. It stands
in for discord.js in the reconciler, privacy, template, control center and
simulated-flow tests. `simulatedFlows.test.js` also runs the real interaction
router and event hub, so role panels, applications, logging, onboarding,
security detection and reviews are exercised from the button, menu or gateway
event to the database and the messages posted.

How Discord itself behaves (timing, rate limits, real permission data, how
clients draw messages) is not simulated. Those items are listed as LIVE TEST
REQUIRED, or covered by the live steps, in
[ACCEPTANCE-CHECKLIST-6.0.0.md](ACCEPTANCE-CHECKLIST-6.0.0.md).

## New 6.0 suites

| File | Tests | Covers |
| --- | --- | --- |
| `authz.test.js` | 12 | Lane rules; `outranks`; `senior`; tiers from role IDs only; Discord Administrator grants nothing; Member role filtered; bot owner vs server owner; principal-owner actions; lane-specific denial text; archive readers; ticket queue routing as in 5.x; role assignment; the one-time 5.x conversion (idempotent; keeps roles carrying Discord's Administrator permission as Administrator; skips excluded, managed and Member roles; later renames and permission changes grant nothing) |
| `policies.test.js` | 6 | Every command and subcommand has a valid policy; no entry names something that does not exist; high-impact floors; group fallback; path parsing; every component route declares a valid policy or is a reviewed exception, and the template form keeps the Administrator floor |
| `platform.test.js` | 16 | Locks (expiry, 5.x rows, no cross-purge, always released); confirmation sessions (user, server, action, target, once, expiry, cancel); manifests; custom ID parsing; route policy checked before the handler and IDs never authorize; event hub ordering, isolation and `STOP`; scheduler (once, backoff, give up, no-handler, startup recovery, `ensure`, `cancel`); presentation; payload limits; privacy validator (every reason code, legitimate readers); control center session guard; bounded gateway message cache |
| `panelsReconcile.test.js` | 15 | First post; `CURRENT` untouched; a 5.4.1 panel edited in place with no duplicate; legacy embed replaced; content change; deleted message with and without repair; foreign message never edited; permission, deleted-channel and Discord failures classified and recorded; rejected edit leaves state unchanged; concurrent sync refused; unconfigured / unknown / retired; staff panel privacy; moving a panel; duplicate detection; explanations |
| `moderation.test.js` | 10 | Pending → applied; refused action recorded as failed with Discord's reason; failure wording; stuck cases listed; voiding rules; reason history; history paging; escalation once per threshold; exemptions and hierarchy guards; failed automatic actions |
| `migration025.test.js` | 4 | A 5.4.1-schema file database with data upgrades with a verified backup and identical rows and values; second run is a no-op; a migration that would delete rows is refused and names the backup; interrupted upgrade resumes |
| `features6.test.js` | 8 | Template validation (placeholders, links, tones, names); placeholder filling and hashing; duplicate; publish, update in place, deleted-copy report and re-post; permission refusal; temporary-role sweep; diagnostics without paths; backup restore confirmation (Owner only, session-bound, cancel) |
| `renderer.test.js` | 6 | Every panel within limits, routed, sentence case, no decorative numbering, no emoji, one image at most; banners opt-in; hash moves with design, renderer and definition versions; every control center page renders for an owner; no secret values shown; capitals from older code rendered in sentence case |
| `simulatedFlows.test.js` | 20 | Through the real router and event hub. Role panels: eligibility with reasons, validation, posting and in-place edits, toggling within the limit, single-choice and add-only panels, re-checks on every use; temporary roles. Applications: review message and queue limit, delivery failure, the form's tier, one decision, the applicant's direct message, follow-up role safety, appeals linked to their case. Logging: own and default destinations, destination checks. Onboarding: Member role, one welcome card that mentions only the new member, unsafe setups, retry. Security: dangerous permissions on real permission sets, raid incident and quarantine, audit-log attribution and containment, trusted users. Reviews: cards, staff-only decisions, 5.x reviews keep their layout, browse counts |

## Inherited suites (adapted)

`automod` 12 · `backupModel` 2 · `channelAccess` 10 · `commandAccess` 10 ·
`commandDescriptions` 1 · `commandOptionOrdering` 2 · `components` 9 ·
`configSecurity` 3 · `core` 7 · `deploymentAndApplicationOpen` 2 ·
`engagement` 9 · `erebusTheme` 4 · `featurePanels` 7 · `integrity` 5 ·
`nicknameBatchMigration` 1 · `nicknameHandles` 3 · `premiumQuality` 4 ·
`ratings` 3 · `reworkDesign` 4 · `roleIcons` 4 · `rolePolicy` 8 ·
`sellerCommerce` 10 · `serverAudit` 3 · `setupPolicy` 32 ·
`setupPreviewLimits` 1 · `setupRunJournalMigration` 1 ·
`setupTicketEntryAndRepair` 8 · `staffAccessDiagnostics` 5 ·
`submissionPrompts` 5 · `supportExperience` 5 · `supportWorkflowSecurity` 4 ·
`ticketCloseRequestCommand` 11 · `ticketCloseRequestCommandMigration` 1 ·
`ticketCloseRequestMigration` 2 · `ticketClosureWorkflowMigration` 1 ·
`ticketInactivity` 6 · `ticketIntakeMigration` 1 · `ticketLifecycle` 4 ·
`vouchFlow` 5 · `vouchMigration` 2 · `vouchPublicationMigration` 1

## Other verification runs

These were run once while preparing the release; they are not part of
`npm test` because they need the 5.4.1 release code, which is not shipped.

| Run | Result |
| --- | --- |
| Rollback round trip with the 5.4.1 release code | 5.4.1 created a database and wrote a setting, a case and a lock; 6.0 upgraded it (backup written, historical case read as `applied`) and saved a role mapping; 5.4.1's migration runner, case, settings and lock code then worked on the upgraded file and wrote a second case; 6.0 reopened it and saw both cases, the 5.4.1 setting and its own role mapping. No table lost rows at any step; `quick_check` and `foreign_key_check` were clean each time. |
| Command surface comparison | 30 commands and 165 subcommands in 5.4.1; 35 and 204 in 6.0; nothing missing. `/control` and `/setup` keep the same Discord visibility default as in 5.4.1. |
| Command references in the documentation | Every command and subcommand named in the docs and in user-facing source text exists in the registered command tree. |
| Memory after start-up work | 98.0 MB resident, 25.2 MB heap after loading every module, applying all migrations and rendering every panel (no gateway connection). |

## Defects the new tests found

Fixed before release (details in [AUDIT-6.0.0.md](AUDIT-6.0.0.md)):

1. Case events could not be written for applied, failed or expired cases
   (NOT NULL actor), so a refused moderation action showed a database error.
2. Escalation exemptions were ignored for members given as raw payloads.
3. Template refresh could report a deleted copy as current (cached fetch).
4. The backup restore preview's Cancel button had no route, and Apply
   accepted Administrators although restore is Owner-only.
5. Role panels could not offer or apply any role, and approving an
   application that grants a follow-up role, choosing the Member role in
   `/control` and `/temprole add` failed: a permission bitmask was read as a
   list.
6. `/rolepanel create` without a role limit failed.
7. Approving an application whose follow-up role had been deleted gave no
   role and said nothing.
8. Role panels could skip a role because another option had the same label,
   and did not say when a role could not be removed.
9. The appeal review hint read "Appeal a decision decisions need …".

Checking the documentation against the code found six more, also fixed and
now covered by tests or the gates: the access conversion ignored Discord's
Administrator permission, the template form did not recheck access on submit,
plain-text custom IDs were outside the gate's check, the message cache was
unbounded in time, the edit log could fail on uncached messages, and AutoMod
started a timer on load.

## How to run

```bash
npm ci
npm test          # all suites
npm run build     # static and runtime gates
node --test tests/panelsReconcile.test.js   # one suite
```
