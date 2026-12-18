# EREBUS 5.3.5 Installation

1. Stop EREBUS in Pterodactyl.
2. Back up the current project files and persistent `data` directory/database.
3. Upload and extract this ZIP into `/home/container` (the archive root contains `index.js`).
4. Preserve the existing `.env` and `data` directory. Do not replace secrets with `.env.example`.
5. Keep the existing `node_modules` if dependencies are unchanged; otherwise run `npm ci` from the project root.
6. Start EREBUS with `node index.js`.
7. Confirm the startup log reports build `5.3.5` and that migration `022_member_nickname_batches` was applied.
8. Confirm the bot has Manage Nicknames, its highest role is above the intended members, and Server Members Intent is enabled.
9. Run `/rename all` as the server owner or Staff Manager. Review the preview before pressing **Apply nicknames**.
10. Use `/rename status job_id:<id>` to track progress. Use `/rename restore job_id:<id>` to restore original names after reviewing the restore prompt.

The command changes server nicknames only. It excludes Discord-marked bot accounts, quarantined accounts, staff roles, the guild owner, and members above the bot's role hierarchy.
