# Upgrading to 6.0, backups and rollback

Your 5.4.1 data is kept. The upgrade adds tables and columns only, takes a
verified backup before it changes anything, and refuses to continue if any
table would lose rows. Still, follow these steps in order.

## Before you start

- Note where your database is. Default: `data/erebus.db` in the bot folder
  (or `/data/erebus.db` on hosts with a writable `/data`), unless
  `DATABASE_PATH` is set. 6.0 uses the same location.
- Have shell or file-manager access to the bot folder.
- Pick a quiet moment: the bot is offline for a minute or two.

## Upgrade steps

1. **Stop the bot.**
2. **Take your own copy** of the database as well, for peace of mind:

   ```bash
   npm run backup
   ```

   (run with the 5.4.1 code still in place). If that is not possible, copy
   `erebus.db` together with any `erebus.db-wal` and `erebus.db-shm` files
   while the bot is stopped.
3. **Replace the code.** Extract the 6.0 ZIP over the bot folder so that
   `index.js` and `package.json` sit at the top. Keep `.env` and `data/`.
   Delete `src/` first if you can, so no 5.x file stays behind (6.0 removed
   `src/events/index.js` and `src/systems/index.js`; the quality gate checks
   for them).
4. **Install dependencies:** `npm ci`
5. **Check before starting:** `npm run health`

   This applies migration 025 with its verified backup and prints:

   ```
   migrations applied this run: 025_platform_foundation
   integrity: ok
   modules: 35 · commands: 35 · …
   ```

   The backup is written to `data/backups/erebus-pre-migration-025_platform_foundation-<time>.db`
   (or `EREBUS_BACKUP_DIR`).
6. **Start:** `npm start`. On start EREBUS publishes all 35 commands and
   reads them back, converts 5.x access to role IDs once — staff roles
   recognised by name, and roles carrying Discord's Administrator permission
   (recorded in the audit log) — and updates your managed panels in place.
7. **Check in Discord** using the live checklist in
   [ACCEPTANCE-CHECKLIST-6.0.0.md](ACCEPTANCE-CHECKLIST-6.0.0.md): `/help`,
   `/control`, `/panels status`, `/diagnostics`.

## What migration 025 changes

Only additions:

- new columns, all nullable or with a default that describes old rows
  truthfully (for example historical cases read as `applied`, which is what
  5.4.1 recorded);
- new tables for sessions, panel deployments, command sync runs, case events,
  trusted users, templates, managed messages, temporary roles, application
  events and schema metadata.

No table is dropped or rewritten and no existing value is changed.

`npm run migrate -- --status` shows applied and pending migrations without
changing anything.

## If something goes wrong during the upgrade

- **Health or start reports "Migration verification failed: rows decreased
  in …".** Stop. The message names the backup to restore. Restore it (below)
  and report the problem; do not retry blindly.
- **Health reports an integrity problem.** Restore the backup.
- **The bot starts but commands are missing in Discord.** Run
  `npm run deploy` and read its output; `/diagnostics commands` shows the
  last sync and any difference between published and registered commands.
- **A panel shows an error status.** `/panels status` explains each one in
  plain words (for example "Privacy check failed — @everyone can view this
  channel"). Fix the cause, then run `/panels repair` (re-post a deleted
  message) or `/panels sync` (update in place).

## Restoring a backup

1. Stop the bot.
2. Move the current `erebus.db` (and any `-wal` / `-shm` files) aside — do not
   delete it yet.
3. Copy the backup file to the database location and name it `erebus.db`.
4. Start the bot (or run `npm run health` first). If the backup predates 025
   and you are on 6.0 code, the migration runs again, with a new backup.

Backups made by EREBUS were checked when they were written (`quick_check`
and per-table row counts against the live database), so they are complete
copies.

## Rolling back to 5.4.1

6.0 stays compatible with 5.4.1 data: 5.4.1 ignores every table and column
025 added. You can therefore choose either:

- **Keep the migrated database.** Put the 5.4.1 code back, keep `data/`,
  `npm ci`, start. Changes made under 6.0 stay in the file.
- **Return the file to its exact pre-upgrade state.** Restore
  `erebus-pre-migration-025_platform_foundation-<time>.db` (or your own copy
  from step 2) as above, then start 5.4.1. Anything changed under 6.0 since
  the upgrade is lost.

Then run 5.4.1's `npm run deploy` so Discord's command list matches 5.4.1
again (6.0 registered commands 5.4.1 does not publish).

Note: 5.x role-name access returns with the 5.4.1 code. The 6.0 role-ID
settings stay in the database and are used again if you return to 6.0.

This was checked with the 5.4.1 release code: a database created by 5.4.1,
upgraded by 6.0, used by 5.4.1 again and reopened by 6.0 kept every row, passed
`quick_check` and `foreign_key_check` at each step, and kept both releases'
changes.

## Routine backups

- `npm run backup` (optionally `-- <label>`) writes a verified copy at any
  time, even while the bot is running.
- `/backup create` takes a snapshot of server structure (roles, channels,
  EREBUS settings) for an additive restore — this is separate from the
  database file backup.
- Keep copies somewhere other than the bot's host.
