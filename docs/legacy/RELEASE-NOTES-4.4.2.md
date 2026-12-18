# EREBUS 4.4.2 — Setup crash fix and execution journal

## Critical setup fix

- Added `adminRoles` and `paymentRoles` to the persisted setup plan. The 4.4.1 code built these role groups but did not include them in the returned plan, while the preview and apply paths dereferenced `plan.adminRoles.ids`. This caused `/setup all` to fail while building the preview and could also crash an apply attempt using an older saved plan.
- Added setup-plan normalisation at preview and apply boundaries. Missing role-group objects and optional change arrays receive safe defaults, and legacy snapshots use any available role-summary data without inventing roles.
- The setup command now records and marks a preview failure instead of leaving an apparently usable planned run behind.

## Audit and recovery visibility

- Added migration `014_setup_run_journal`; existing `setup_runs` records are preserved and gain progress/error fields.
- Each setup run now records a durable event timeline, latest operation step, applied items, warnings and skipped items.
- The apply path records the start of category creation, configuration writes, permission phases, AutoMod/security initialization and panel sync. Report entries are saved as they are added.
- Added `/setup audit` to show the latest run, last operation, recorded applied items, warnings and recent events. An `applying` or `failed` status is not treated as safe to blindly retry; inspect the audit and the actual Discord server first.

## Loader and deployment

- Root loader reports build `4.4.2`.
- `npm start` now goes through the root loader, which validates the runtime and dependencies before launching `src/index.js`.
- Existing role names, colors, role permission bits and hierarchy are preserved. Setup still creates only missing per-ticket-type categories after explicit Apply; it does not create/delete roles or ordinary channels.

## Upgrade

1. Back up the current bot files and `/home/container/data/erebus.db` before replacing anything.
2. Upload the complete archive contents into the container root, not into a nested folder.
3. Run `npm install` (or `npm ci` if the host has the matching lockfile) and restart the bot.
4. Confirm the startup log says `build 4.4.2` and that migration `014_setup_run_journal` was applied.
5. Run `/setup audit` first to inspect the failed run from the previous version. Then run `/setup status`, create a fresh `/setup all` preview, review it, and only then press Apply.

Do not delete the existing database or manually repeat setup operations to clear old state.
