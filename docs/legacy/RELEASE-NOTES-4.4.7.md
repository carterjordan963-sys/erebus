# EREBUS 4.4.7 — startup hotfix

## Fixed
- Shortened the `/config staff` subcommand description to comply with Discord's 100-character description limit. This fixes the startup crash in 4.4.6 at `src/commands/config.js` while the command builder validates metadata.
- Added a source-level static check and focused regression test for overlong literal slash-command and option descriptions, preventing the same startup failure from silently recurring.
- Bumped the package and startup loader build identifiers consistently to 4.4.7.

## Install
1. Stop EREBUS and back up the project and `data/erebus.db`.
2. Replace project files with this release, keeping `.env` and `data/` intact.
3. Run `npm install --no-fund --no-audit` (or `npm ci` if you use the lockfile exactly).
4. Run `npm run deploy`, then restart the bot.

No database migration is required.
