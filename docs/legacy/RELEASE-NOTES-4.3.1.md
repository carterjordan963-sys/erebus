# EREBUS 4.3.1 — Protected Access Policy

This is a source update to the 4.3.0 reliability baseline. It does not require a database migration and does not rewrite existing server settings.

## Member-role policy

The configured Member role is reserved for the join handler. It cannot be:
- Added to the staff-role list.
- Used as a level reward.
- Added or removed by new automation workflows.
- Added or removed by legacy automation workflows already stored in the database.

The permission service filters the configured Member role out of staff authorization even if an old database setting contains it. Legacy level rewards targeting that role are not applied and are omitted from public reward displays.

## Product cleanup

- Removed the retired Member information panel from `/config channel` choices.
- Hid legacy `channels.roles` and `roles.verified` settings from the current config view without deleting them.
- Server audit and staff authorization share the same role filtering policy.
- Level settings no longer imply that announcements are posted into the welcome channel.

## Verification

- `npm run check`: passed; 101 JavaScript files syntax-checked and local imports resolved.
- Focused dependency-independent test set: 33/33 passed across 11 test files.
- Three Discord.js-dependent test files remain blocked in this environment because `discord.js` is not installed. Live Discord API checks have not been performed.

## Upgrade

Keep the existing `.env` and `data/erebus.db`. Replace source files, run `npm ci`, `npm run check`, `npm test`, `npm run deploy`, and restart. No schema migration is required for this release.
