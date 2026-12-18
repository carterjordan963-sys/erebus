# EREBUS Development Log

Append newest entries at the top. Record only work actually performed and verified.

## Session entry template

Date:
Project area:
What I inspected:
What I changed:
Files changed:
Commands/tests run:
Verified results:
Known failures:
Decisions made:
Owner input needed:
Next exact step:

---

## 2026-12-15 — Upgrade to 6.0.4, root-caused panel read-back bug, all tests green

Date: 2026-12-15
Project area: EREBUS Discord bot, install at `C:\Users\gtre3\EREBUS` (no git repo)
What I inspected: `EREBUS-6.0.4-TICKET-FIX.zip`, every failing test (`tests/migration025.test.js`,
`tests/policies.test.js`, `tests/ticketPanelActions.test.js`, `tests/features6.test.js`), `src/panels/reconciler.js`,
`src/ui/fingerprint.js`, `src/ui/layouts.js`, the live panel messages in guild 1483150364030144675.

What I changed:
- Upgraded the install to 6.0.4 over 6.0.3 after a verified pre-upgrade backup
  (`data/backups/erebus-pre-6-0-4-2026-12-15T21-19-11-644Z.db`, 74 tables, 362 rows). `npm ci` reinstalled 26 packages.
- `src/commands/setup.js`: `/setup archive-access` declared required `enabled` after optional `role`/`member`, so the build
  refused to start. Reordered to `enabled`, `role`, `member`; option names, ids and behaviour are unchanged.
- **Root-caused the READBACK_MISMATCH after the upgrade** (the previous session's fix had been overwritten by the 6.0.4
  files): measured against the **live** Discord payload instead of guessing. Rendered vs live differed by exactly
  `[0].spoiler: false` — Discord always reports a container `spoiler` flag that `card()` never sets, so with
  `accent_color` tolerance alone every panel failed. `src/ui/fingerprint.js` now drops the documented live defaults
  (`id` on any component; `accent_color` and `spoiler` on a type-17 container) *only* for live comparison; a panel
  that explicitly sets an accent or spoiler still differs from those defaults and is compared normally.
  `src/panels/reconciler.js` compares with `liveMatches()` (field by field, order-insensitive fallback) at both
  read-back sites and in the audit. Stored content hashes are unchanged.
- Fixed the reconciler edit path: `liveMatches(desired, readBack)` was handed the whole message object (a temp
  PowerShell rewrite also left two lines merged and double-encoded `·`/`—` characters, repaired).
- Test upkeep for 6.0.4's new `025_ticket_inactivity_window` migration: `tests/migration025.test.js` expected only
  `025_platform_foundation, 026_platform_event_inbox`. Updated both expectations; the upgrade semantics
  (idempotent re-run, resume at first unrecorded migration) are unchanged and still asserted.
- `tests/policies.test.js`: added `button:ticket:inactivityKeepAlive` to the reviewed public "tickets" policy group
  (6.0.4's keep-alive route; its policy is already enforced).
- `tests/ticketPanelActions.test.js`: 6.0.4 deliberately removed the member-side "request closure" button (staff start
  closure with `/ticket close-request`, the opener answers in-ticket). The test encoded the old workflow; it now asserts
  the new one — no `requestClose` on the member card, legacy withdraw control only for member-originated requests,
  staff controls still absent from the member panel.
- `tests/features6.test.js`: the diagnostics assertion `latestMigration.id.startsWith('025')` broke once 026 existed.
  It now asserts the reported id is a real migration file and at or past the 5.4.1 baseline.
- Re-added `tests/components.test.js` read-back tests (transport defaults ignored, six kinds of real design change
  still caught).

Files changed: `src/ui/fingerprint.js`, `src/panels/reconciler.js`, `src/commands/setup.js`, `tests/components.test.js`,
`tests/migration025.test.js`, `tests/policies.test.js`, `tests/ticketPanelActions.test.js`, `tests/features6.test.js`.

Commands/tests run: `npm ci`, `npm run build`, `node --test --test-reporter=spec tests/*.test.js`,
and one temporary read-only live diagnostic (deleted afterwards).

Verified results: 333/333 tests pass; static gate (213 files) and runtime gate (36 modules, 35 commands, 89 routes,
10 job kinds, 11 panels, 83 custom IDs, 27 migrations, 74 tables) pass; `025_ticket_inactivity_window` applied on start
with a verified pre-migration backup (74 tables, 366 rows); after restart all 10 panels report `UPDATED` with no
read-back warnings, including one scheduler pass; the temporary live diagnostic showed rendered and live payloads
matching for all 10 panels field by field.

Known failures: none. `ticketTranscripts=PRIVACY_VALIDATION_FAILED` is the existing privacy guard (the transcripts
channel is readable by members), not a regression.

Decisions made: treat Discord's read-back defaults as transport, never as design; prove the difference from a real
payload before changing comparison logic; update stale tests to the new intended behaviour instead of editing product
code to satisfy them.

Owner input needed: reset the bot token (it was pasted in chat) and put the new one in `.env` line 6; the loader source
the last message referred to was not attached; website work still needs the repo.

Next exact step: run `/panels status` and `/panels repair` in Discord to confirm from the bot's own view.

---

## 2026-12-15 — Local Windows install, panel read-back fix, context sync

Date: 2026-12-15
Project area: EREBUS Discord bot (only project present in this workspace; no website, backend or loader source found)
What I inspected: The 6.0.3 zip (309 files), its `package-lock.json` (26 registry packages, no install scripts),
`index.js`, `src/panels/reconciler.js`, `src/ui/fingerprint.js`, `src/ui/components.js`, `tests/panelsReconcile.test.js`,
`tests/helpers/fakeDiscord.js`, `docs/*`, and (after handoff) `EREBUS_CONTEXT.md`, `AGENTS.md`.

What I changed:
- Installed the bot at `C:\Users\gtre3\EREBUS` (`npm ci`). Added `START-EREBUS.cmd` / `STOP-EREBUS.cmd`
  with a wrong-folder guard and an automatic dependency install if `node_modules` is missing.
- Added the Node.js folder to the user PATH (it was missing, so `npm` failed in plain cmd windows) and set
  the current-user PowerShell execution policy to RemoteSigned.
- **Fixed a real panel bug:** `reconciler.js` compared Discord's read-back against raw discord.js
  *builder* objects. A builder's own `toJSON()` omits API fields (e.g. `spacing: 1`), so a correct
  layout could fail its own comparison and log `READBACK_MISMATCH`. The comparison now uses the exact
  serialized payload, compares field by field, ignores only generated `id`s and optional container
  `accent_color`, and ignores outer array order only as a last resort. The stored content hash is unchanged.
- Added tests (`tests/components.test.js`): transport fields ignored, and mutation checks for text,
  missing section, button label, disabled button, extra component, container flag.
- Copied `AGENTS.md`, `EREBUS_CONTEXT.md` and this log into the bot folder. Created `SETUP-NOTES.md`.
- Deleted `first-run.log` (a start log that would have recorded the token; verified it never printed the token
  — the logger redacts it).

Files changed: `src/panels/reconciler.js`, `src/ui/fingerprint.js`, `tests/components.test.js`,
new `START-EREBUS.cmd`, `STOP-EREBUS.cmd`, `SETUP-NOTES.md`; new handoff files copied in.
No migration, no schema change, no database deletion, no `.env` or lockfile change.

Commands/tests run: `npm ci`, `npm run build`, `npm test`, `npm run health`, a live start (`node index.js`),
and a render check of all 11 panels through the real settings path.

Verified results: `npm run build` passes (211 files, 36 modules, 35 commands, 26 migrations, 74 tables).
`npm test`: 329/330 pass. `npm run health` passes with the token present. The live start connected to
Discord (server 1483150364030144675), verified 35/35 commands and was ready in ~2s. All 11 panels compare
equal against their own serialized payload with the new comparison.

Known failures:
- `features6.test.js` "diagnostics ... latestMigration startsWith 025" fails: the test asserts migration 026
  starts with "025". It fails identically on an unmodified copy; not caused by this work. Not fixed (test bug, owner to decide).
- The `READBACK_MISMATCH` fix is verified in tests and against rendered payloads, not by a live Discord
  read-back after `/panels repair`.

Decisions made: no git repo in the bot folder, so no commits. No `node_modules` patches, per AGENTS.md.
The `../User` error was investigated but not reproduced (see `SETUP-NOTES.md`).

Owner input needed:
1. Reset the bot token in the Discord Developer Portal (the current one was posted in chat) and update line 6 of `.env`.
2. Run `/panels repair` (owner) after a restart so the panel fix applies live.
3. Nothing else: the website, backend and loader sources are not in this workspace.

Next exact step: restart the bot, run `/panels repair`, then `/panels status` and `/diagnostics overview`;
paste the results so they can be recorded here.

---

## Initial handoff — 2026-12-15
- Created `EREBUS_CONTEXT.md` as a consolidated project brief from available conversation context and retrieved prior project details.
- Created `AGENTS.md` to instruct Codex to read the context, inspect the real workspace, preserve data, verify changes, and maintain this log.
- No project source code was inspected or changed as part of creating these handoff documents.
- Important: this handoff is not a full export of every historical chat or a verification of the current local repository. Treat historical paths and runtime details as leads to verify.
