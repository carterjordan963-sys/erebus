# EREBUS 5.4.1 — Owner authorization compatibility hotfix

## Issue

In 5.4.0, command authorization already treated the configured EREBUS application owner as an owner, and channel access already protected the explicit `Owner`, `EREBUS Owner`, and `Server Owner` role names. The setup/staff-access approval helper had a separate check that accepted only `guild.ownerId`. That mismatch blocked the EREBUS owner from running `/setup all` and approving its setup preview in a server they manage but did not create.

## Fix

- Setup approval now uses EREBUS's common owner access level.
- Common owner access includes the actual Discord guild owner, configured EREBUS application owner IDs, and the exact owner role names already recognized by channel-access policy (`Owner`, `EREBUS Owner`, and `Server Owner`).
- Ordinary Administrator permission and unrelated roles do not grant owner approval.
- The existing private setup preview and explicit Apply setup confirmation remain in place. The change does not auto-apply any Discord changes.

## Preservation

No command handlers, database schema, migrations, environment variables, channel mappings, role mappings, permission targets, ticket workflows, or panel definitions were intentionally changed. The 5.4.0 ticket closure workflow and data migrations are retained.

## Validation

- Static project gate: passed (JavaScript syntax and local import checks).
- Owner-role resolver test: passed.
- Full integration suite: not run in this workspace because dependency installation did not complete; verify `/setup all` in the target server after deployment.

## Deploy

Upload this archive as a full deployment, preserving the existing `.env` and persistent database volume. No migration or environment-variable update is required for this hotfix. Confirm the startup log reports build `5.4.1`, then run `/setup all` as the configured EREBUS owner or a member with the explicit EREBUS Owner role. Review the plan and press Apply setup when ready.
