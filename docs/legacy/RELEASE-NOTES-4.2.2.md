# EREBUS 4.2.2 — Reliability patch

This is a source update for the existing EREBUS 4.2.1 project. It is not a claim that every feature in the original large product specification is finished.

## Changes

- `/welcome channel` validates same-guild text destination and bot permissions (View Channel, Send Messages, Embed Links, Attach Files) before saving.
- `/welcome settings` displays missing permissions.
- Configured welcome destinations no longer silently fall back to DMs if the destination is missing or inaccessible. The delivery is logged as a failure and the idempotency record is released for a later retry.
- Token discovery no longer reads unrelated Git/update/package variables or generic `TOKEN`; only `DISCORD_BOT_TOKEN`, `DISCORD_TOKEN`, and `BOT_TOKEN` are accepted.
- Startup instructions no longer advise placing a Discord bot token in unrelated host variables.
- Added credential-source regression tests.

## Verification

- All JavaScript files passed `node --check`.
- 20 dependency-independent tests passed.
- The full suite could not be completed in this environment: `npm ci` timed out and Discord.js-dependent test files could not load because `discord.js` was unavailable.
- No live Discord test was run. Ticket channel deletion, welcome delivery, vouch modals and clip uploads still need validation in a private test guild.

## Safe update

1. Back up the current project and its `data/erebus.db`.
2. Replace the source files with this release, but keep your existing `.env` and database.
3. Install dependencies with `npm ci` on your host.
4. Run `npm test` and `npm run health`.
5. Restart the bot and run `/welcome settings`, `/welcome channel destination:#your-welcome-channel`, then `/welcome test`.

This archive intentionally omits the bundled development database so it cannot overwrite your server's stored settings or records. This release has no database migration.

## Follow-up patch: 4.2.3

The public self-assignable Member role flow has been removed. Configure the single automatic join role with `/config member-role action:set role:@Member`. New joins receive it automatically. The role panel is now informational only and cannot grant or remove roles. Existing role-menu records are retained in the database for safe preservation, but the old selector handler and command are no longer shipped.
