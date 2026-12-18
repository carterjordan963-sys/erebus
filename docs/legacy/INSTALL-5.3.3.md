> **Superseded:** This guide is for EREBUS 5.3.3. For the corrected role-based staff access fix, follow `INSTALL-5.3.4.md` instead.

# EREBUS 5.3.3 — installation guide

This is an in-place source update for the existing EREBUS bot. It is not deployed to Discord automatically.

## Before replacing files

1. Stop the bot in the Pterodactyl panel.
2. Download a backup of the current project and make a separate copy of the existing `data/` directory/database.
3. Keep your current `.env` file and all files under `data/`. Do not replace them with the example environment file or a blank database.

## Install

1. Upload this ZIP to `/home/container` and extract it over the existing project files.
2. When prompted, replace the application/source files. Do **not** replace `.env` or the existing `data/` directory.
3. Confirm the server is using Node.js 22.5 or newer (Node.js 24 is suitable).
4. Set the Pterodactyl startup command to `node index.js`.
5. Start EREBUS and wait for its additive database migrations to complete. The new migration adds ticket closure-request fields and adjusts only the old built-in inactivity defaults; it does not delete ticket records.

## Apply the Discord changes

1. In Discord, confirm the `Erebus | Owner` role is assigned only to the person who should have unrestricted EREBUS access.
2. Remove Discord's **Administrator** permission from non-owner staff roles/accounts. Discord Administrator bypasses channel overwrites, so EREBUS cannot restrict those users by channel permission alone. Do not remove Administrator from the server owner.
3. Confirm the bot has **Manage Channels**, **Manage Roles**, **View Channels**, and **Manage Messages** where appropriate. Move the EREBUS bot role above the roles whose custom icons it must edit.
4. Run `/setup all`. Review the preview and its warnings, then press **Apply setup**. The setup applies reversible, per-member channel restrictions; it does not rename roles, delete channels, or change global role permissions.
5. Verify the result with a Support, Moderator, Staff Manager and Inner Circle test account. Use `/setup audit` if setup reports preserved manual overwrites or permission warnings.

## Expected access

- The actual server owner and the designated `Erebus | Owner` role are unrestricted.
- Support, Moderator and Staff Manager cannot post in ordinary public channels or unrelated private areas. They can work in actual tickets and the exact staff-chat channel. Moderators and Staff Managers can also write in review queues. Support, Moderator and Staff Manager can read the ticket-transcript archive but cannot post there.
- Inner Circle can read and reply only in actual open ticket channels and the exact staff-chat channel. It does not receive category-container, log, archive, selector-panel or general-channel access.
- Discord Administrator is an unavoidable bypass and must be removed from non-owner staff if those accounts are to be restricted.

## Ticket behavior

- Members and invited participants can press **Request ticket closure** inside their ticket. The request is recorded and staff are notified in the same ticket.
- The requester can cancel the request by pressing the updated button or replying in the ticket. A human reply resets the inactivity timer.
- By default, EREBUS warns after 23 hours of inactivity and closes at 24 hours total if nobody replies. It archives the HTML transcript before deleting the ticket channel. If the transcript archive is unavailable, the ticket remains open.
- Existing custom inactivity settings are preserved. Administrators can review the configured window with `/ticket status`; the inactivity configuration command is owner/admin restricted.

## Transparent role icons

The ZIP includes 16 separate white 64×64 PNG icons with genuine transparent pixels. `/setup all` will upload matching icons only when Discord exposes the `ROLE_ICONS` feature (Server Boost Level 2), the bot has Manage Roles, and the target roles are below the bot in the hierarchy. Discord-managed and uneditable roles are skipped with a report.

## Rollback

Stop the bot, restore the backed-up source files and `.env`, and restore the database backup only if you need to revert the migration. Take a fresh database backup before attempting a rollback after live use; the new close-request fields are additive and older code may not understand them.
