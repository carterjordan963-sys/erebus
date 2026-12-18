# EREBUS 6.0.0 — Audit report

This report covers the audit of EREBUS 5.4.1 that preceded the 6.0.0 rebuild:
the three reported defects, the further defects the audit found, the defects
the new 6.0 tests caught before release, and what remains unverified.

## Method

- Source: the 5.4.1 release archive (owner-access hotfix build).
- Baseline: on Node.js 24.14.1 with discord.js 14.28.1, the 5.4.1 suite
  passed 215 of 215 tests and its static gate passed (161 files).
- Static review of every module, command, migration and script, with the
  three reported symptoms traced to code.
- 6.0 verification: 315 automated tests, a static gate and a runtime gate
  (see [TEST-REPORT-6.0.0.md](TEST-REPORT-6.0.0.md)). Discord itself is
  simulated in tests; nothing was run against a live server.

## Reported defects

### 1. 30 commands loaded, 24 registered

**Cause.** `src/core/registry.js` (5.4.1, line 10) kept a hard-coded
`PUBLISHED_COMMANDS` allowlist of 24 names, and only those were sent to
Discord. The startup log counted every loaded module, so it reported 30 while
`/automation`, `/config`, `/custom`, `/server`, `/starboard` and `/voice`
never appeared in Discord. Nothing reported the difference.

**Fix.** The allowlist is gone: every loaded command is published. Before
publishing, the whole payload is checked against Discord's limits and against
the access policy matrix (a command without a policy blocks the build). After
publishing, the registered set is read back and compared, and the result is
recorded in `command_sync_runs` (`/diagnostics` shows it).

**Verification.** Runtime gate: 35 commands, all with policies.
`tests/policies.test.js` fails if any command or subcommand lacks a policy or a
policy names a subcommand that does not exist. Live registration is
LIVE TEST REQUIRED (see the acceptance checklist).

### 2. Panels reported "ok" while the old design stayed posted

**Cause.** `src/services/panels.js` (5.4.1, line 214) treated a panel as
stale only when its stored version number differed from the definition, or
the message was not Components V2. A changed design, renderer or content with
the same version number returned `'ok'` (line 224) without touching the
message, and an edit was never read back.

**Fix.** `src/panels/reconciler.js` stores the content hash, design version
and renderer version each panel was published with. A panel is edited in
place when any of them differ (or the message is not Components V2), the
message is read back and its fingerprint compared with what was sent, and
every attempt is written to `panel_deployments` with an exact status
(`CURRENT`, `UPDATED`, `CREATED`, `MESSAGE_DELETED`, `ACCESS_DENIED`,
`PRIVACY_VALIDATION_FAILED`, …) and error. A read-only audit reports
`UPDATE_REQUIRED` and duplicate copies without changing anything.

**Verification.** `tests/panelsReconcile.test.js` (15 tests) drives the
reconciler against a simulated server: a 5.4.1 panel row is detected and
edited in place with no duplicate; a legacy embed message is replaced; a
deleted message is reported and re-posted only on repair; foreign messages
are never edited; failures are classified. `tests/renderer.test.js` proves
the hash changes when the design, renderer or definition version changes.

### 3. Transcript archive refused by the privacy check

**Cause.** `archiveReadiness` in `src/systems/tickets.js` (5.4.1, line 1060)
accepted only archive roles, the server owner's user ID and EREBUS's own
member as readers. Any other View Channel allow — EREBUS's own managed
integration role, owner-tier roles, administrator roles — counted as an
"unexpected viewer". The result was only `{ ready: false }`, so a correctly
private archive was refused with no reason given.

**Fix.** `src/panels/privacy.js` validates staff and archive destinations
with explicit readers (EREBUS's member and managed role, the server owner,
owner-tier roles, and archive roles or staff roles depending on purpose) and
returns every problem with a reason code and the role or member responsible
(`EVERYONE_CAN_VIEW`, `MEMBER_ROLE_CAN_VIEW`,
`UNAUTHORIZED_ROLE_CAN_VIEW (@Role)`, `BOT_CANNOT_ATTACH`, …). Roles with
Discord's Administrator permission are reported as a note, not a failure.

**Verification.** `tests/platform.test.js` covers every reason code and the
accepted readers; `tests/panelsReconcile.test.js` checks the staff panel is
refused in a public channel and published once it is private.

## Further defects found in 5.4.1

| Area | Defect | 6.0 change |
| --- | --- | --- |
| Locks | Claiming a lock deleted every lock older than the caller's TTL, so a short claim could remove a longer one held elsewhere. | Each claim carries its own expiry; 5.x rows without one are treated as 10-minute claims. |
| Owner access | When the application owner could not be read, every server's owner was added to the global owner list. | Bot owners (global) and server owners (own server only) are separate. |
| Access | Role *names* granted access, and Discord's Administrator permission granted the admin level, so renaming a role or changing a role's permissions changed who could do what. | Explicit role IDs only. Both kinds of 5.x grant are converted once per server with an audit record. |
| Panels | No record of what was published or why a sync failed. | `panel_deployments` journal and per-panel status. |
| Moderation | The Discord action ran first and a case was written only on success, so failed attempts left no record; reason edits overwrote the old reason. | Pending → applied/failed lifecycle; `case_events` keeps before and after values. |
| Design | The "amber" warning tone was grey, so warnings looked like ordinary notices. | Distinct status tones in `src/ui/tokens.js`. |

## Defects found by the 6.0 tests and fixed before release

| Defect | Effect if shipped | Fix |
| --- | --- | --- |
| `case_events.actor_id` was NOT NULL, but applied/failed/expired events were written without an actor. | A refused moderation action surfaced a raw database error instead of the reason; applied actions logged a false "stuck" error. | Column nullable (NULL = EREBUS acting on its own), actors passed where known, status and event written in one transaction. |
| Escalation exemption only read discord.js collections. | Exempt roles were ignored for members given as raw payloads. | Uses the shared role reader that handles every member shape. |
| Startup job recovery only reset jobs claimed more than 5 minutes earlier. | A crash right after a claim left the job stuck. | At startup every `running` job is reset (`recover({ all: true })`). |
| Template refresh used a cached message fetch. | A deleted copy could be reported current. | Forced fetch, as the panel reconciler does. |
| The restore preview's Cancel button pointed at e3:ctrl:home, a 5.4.1 control-center route the rebuilt control center no longer registers; its Apply button checked Administrator although /backup restore needs Owner, and took the backup ID from the button. | Cancel would have answered with an error; an Administrator holding such a button could have applied a restore. | Restore runs through a confirmation session bound to the owner, server and backup; Apply and Cancel are Owner-tier routes. The runtime gate now fails the build if any custom ID in the source has no route. |

Routes of the 5.4.1 control center that 6.0 does not keep (ctrl:home, ctrl:health, ctrl:modules, ctrl:openQuick, ctrl:setAdmins, ctrl:setStaff) were used only on ephemeral control-center screens, never on posted panels. A screen left open across the upgrade answers "This control belongs to an older panel"; /control opens the new one. Every other 5.4.1 route is still registered.

## Found while verifying the documentation

Checking every statement in these documents against the code turned up the
following, all fixed before release:

| Finding | Effect if shipped | Fix |
| --- | --- | --- |
| The one-time access conversion handled role names only, but 5.4.1 also gave its admin level to anyone with Discord's Administrator permission. | Members whose EREBUS access came from that permission would have lost it on upgrade. | Roles carrying Administrator are saved as Administrator roles in the same one-time conversion (`authz.test.js`). |
| The template form's submission did not recheck access (the command that opens it did). | Someone whose tier was removed while the form was open could still save it. | The route now carries the Administrator policy; `policies.test.js` lists every route without a policy and fails on any new one nobody reviewed. |
| The runtime gate checked custom IDs built with `cid()` only. | An ID written as plain text could ship without a route. | The gate also reads IDs written as text: 82 IDs, all routed. |
| The gateway message cache kept up to 200 messages per channel for the life of the process. | Avoidable memory use on the 256 MB host. | At most 100 per channel, swept after six hours (`platform.test.js`). |
| The message edit log read the author of an uncached message without a check. | That log entry could fail for such messages. | Falls back to "unknown" and shows that the old text was not cached. |
| AutoMod started its cleanup timer when the file was loaded. | A timer ran in scripts and tests that never use AutoMod. | The timer starts with the first tracked message and stops when nothing is left. |

Documentation corrections: the release notes said Discord's Administrator
permission granted no tier in 5.4.1 (it granted the admin level); the feature
matrix cited the wrong tests for security, welcome and community features, and
counted 164 instead of 165 subcommands in 5.4.1.

## Found by the simulated feature tests

`tests/simulatedFlows.test.js` runs role panels, temporary roles,
applications, logging, onboarding, security detection and reviews through the
real interaction router and event hub against the simulated server. It found
the following in the 6.0 code, all fixed before release:

| Finding | Effect if shipped | Fix |
| --- | --- | --- |
| `DANGEROUS_PERMISSIONS` in `systems/security.js` is a permission bitmask, but role panels, application approval, the `/control` Member role picker and `/temprole add` read it as a list. | Each of these threw when used: no role could be added to a role panel or picked from one, approving an application with a follow-up role failed, the Member role could not be chosen in `/control`, and `/temprole add` failed. | `dangerousPermissionsOf(role)` in `systems/security.js` lists the dangerous permissions a role holds, and all four use it; the bitmask stays for the permission-gain check. |
| `/rolepanel create` saved "no limit" as an empty value in a column that requires one. | Creating a panel without a role limit failed. | No limit is saved as 0, the column's default. |
| Approval skipped a follow-up role that had been deleted since it was configured. | The application was approved with no role and no explanation. | The review message and the decision record say the role could not be given. |
| Role panels matched refused roles by label and dropped roles they could not remove. | A role could be skipped because another option had the same label, and a member was not told when a role stayed. | Refusals are tracked by role ID, and every role left unchanged is listed with its reason. |
| The appeal review hint was built from the form's label. | Staff saw "Appeal a decision decisions need …". | It reads "Appeal decisions need the Moderator tier or higher." |

## Design risk avoided

A single linear tier ladder (staff < moderator < manager < admin) would have
given every 5.x Staff Manager moderation tools on upgrade. 6.0 keeps the 5.x
scopes as parallel lanes: Staff Manager does not include moderation and
Moderator does not include product management; Administrator and Owner hold
both; a member with both roles keeps both. `tests/commandAccess.test.js` pins
the 5.x scopes through the 6.0 matrix.

## Not verified here

Everything that needs a real Discord connection: command registration
read-back, message edits on real channels, gateway events, rate limits and
real permission errors. These are listed as LIVE TEST REQUIRED in
[ACCEPTANCE-CHECKLIST-6.0.0.md](ACCEPTANCE-CHECKLIST-6.0.0.md).
