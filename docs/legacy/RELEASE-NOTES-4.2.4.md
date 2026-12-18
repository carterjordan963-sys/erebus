# EREBUS 4.2.4 — Cleanup and access-policy release

## Fixed

- Removed a nonexistent `src/systems/roles.js` import that could stop the bot's system loader from starting.
- Added an automated static-import test so missing local modules are caught before packaging.
- Removed the obsolete public verified-role configuration and Control Center role selector.
- Retired the public verification role-grant interaction. Old buttons now respond with a clear notice and do not assign roles.
- Updated legacy verification and member-access panels to information-only content; panel versions were bumped so managed messages update in place.
- Removed role-preference language and stopped help from advertising a public role picker.
- Kept staff-role selectors only in administrator configuration.
- Added the configured Member-info channel to welcome-card links.
- Corrected Control Center copy that claimed goodbye announcements were active.
- Preserved old verification rows and settings for compatibility; no database migration or destructive cleanup is required.

## Configuration / deployment

1. Replace the bot source with this release while keeping your existing `data/erebus.db` and `.env`.
2. Run `npm ci`.
3. Run `npm run deploy` to refresh slash commands (the obsolete `/config verified` subcommand is removed).
4. Restart EREBUS. On startup it will sync the saved verification/member-access panels and remove their old role-grant controls.
5. Confirm `/config member-role action:view` shows the configured join role. The bot needs Manage Roles and its highest role must be above that role.

No new database migration is included. Existing member roles are not changed; automatic assignment applies to new joins.

## Verification

- All JavaScript files under `src`, `scripts`, and `tests` pass `node --check`.
- 24 dependency-independent tests pass, including the new local-import integrity checks.
- Full `npm test` is currently blocked in this build environment because `npm ci` timed out and left `discord.js` unavailable to three test files. Those tests must be rerun after a complete dependency install.
- Live Discord panel sync, role assignment, permissions and ticket channel deletion have not been tested against the production guild.
