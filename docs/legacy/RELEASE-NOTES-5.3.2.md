# EREBUS 5.3.2 — custom role icon automation

- Added the 16 supplied white-on-black role icons as optimized 64×64 PNG assets.
- `/setup all` now previews exact-name role icon matches and uploads the selected icons after the administrator presses Apply.
- Role mapping covers the roles visible in the supplied EREBUS role screenshots; it does not apply reference-server role names to unrelated roles.
- Managed integration roles, missing roles, roles above the bot, and servers without Discord's `ROLE_ICONS` feature are skipped with a clear audit warning.
- Requires Server Boost Level 2 (7 boosts), the bot's Manage Roles permission, and EREBUS's highest role above each target role.
- Existing role names, colors, permissions and hierarchy are preserved. Role icon uploads are tracked so rerunning setup does not re-upload unchanged icons.
- Discord native roles support one icon per role; a separate white dot beside a second icon requires a separate custom role-display panel, not a second role-icon field.
