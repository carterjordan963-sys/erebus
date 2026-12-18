# Upgrade to EREBUS 6.0.3

This is an in-place 6.0 maintenance release. It does not replace the desktop loader, delete Discord channels or roles, or reset the database.

## Before replacing the files

1. Stop the running bot process so SQLite is not being written during the copy.
2. Back up the existing project folder and database. Keep a copy of the current `.env` and the entire persistent `data/` directory outside the replacement folder.
3. Do not use a clean install over the existing data directory. The existing database contains ticket history, transcripts, moderation cases, guild settings, panel bindings, and other server-specific records.

## Install

1. Extract the release ZIP over a separate working folder first and inspect it.
2. Copy the new project source into the bot application directory. Preserve the existing `.env` and `data/` directory; do not overwrite them with the release archive.
3. Use Node.js 22.5 or newer.
4. Install the exact locked dependencies with `npm ci`.
5. Run `npm run backup` with the existing `DATABASE_PATH` configured.
6. Run `npm run migrate`. Migrations are numbered and additive; do not delete or rename the database file.
7. Run `npm test` and `npm run build` before starting the service.
8. Start using the same host startup command as before (`npm start` if the host used the package script).

## Panel refresh

After the bot is healthy and connected, the updated design and renderer versions cause the active permanent panels to be reconciled **in place**. Existing panel messages should be edited instead of duplicated. Review `/panels status` and `/diagnostics` after startup. Do not move, rename, delete, or rebuild existing channels/roles as part of this release.

## Website event bridge

The bridge remains optional. Configure the website URL, shared sync secret, and an existing private staff-alert channel using the `EREBUS_PLATFORM_*` environment variables in `.env`. The bot must reach the website backend over HTTPS in production. Do not paste secrets into Discord messages or commit `.env`. This integration produces review-only staff notifications; it does not issue Synthetic keys or grant customer roles.

## Rollback

1. Stop the bot.
2. Restore the backed-up application files and `.env`.
3. Restore the database backup only if the upgraded code has already run migrations and the rollback target cannot read the newer schema. Otherwise prefer restoring the previous source while retaining the newer database, provided compatibility is confirmed.
4. Start the previous release and inspect logs, tickets, transcripts, and panel status.

Do not restore a database over a newer live database without first taking another backup. Never use a reset or database deletion as a rollback step.

## Verification limits for this prepared release

The source static gate and focused tests pass in the build environment. The full suite is not verified there because `discord.js` could not be installed in that environment; see [RELEASE-NOTES-6.0.3.md](RELEASE-NOTES-6.0.3.md). A production host must complete `npm ci`, `npm test`, `npm run build`, and live Discord acceptance checks before treating the release as production-ready.
