# EREBUS 5.3.5 — Recent Member Nickname Batch

## Added
- New `/rename all` command to preview unique, short, lowercase gamer-style server nicknames for eligible members who joined within the last 7 days (configurable 1–7 days).
- Confirmation step before any nickname changes.
- `/rename status` to view a saved batch.
- `/rename restore` to preview restoration of original server nicknames.
- Durable batch/member records and startup recovery for an interrupted running job.
- Distinct 3–8 character lowercase handles with no numeric suffixes; handle generation avoids current guild nicknames, usernames, and display names.
- Audit records for applied and restored batches.

## Safety
- Discord bot accounts, the guild owner, configured quarantine members, staff roles, and members the bot cannot manage are excluded.
- The command changes server nicknames only; it cannot change Discord account usernames.
- The preview must be explicitly approved by the command operator or server owner.
- A member whose nickname changes after preview is skipped to preserve the newer value.
- Original nicknames are saved and can be restored. Restoration skips a member if someone changed the nickname after EREBUS applied its handle.
- Updates are rate-limited and progress is persisted.

## Requirements
- Bot must have Manage Nicknames.
- Bot's highest role must be above the members it is expected to rename.
- Server Members intent must be enabled in the Discord Developer Portal and the bot must have the Guild Members intent enabled.
- Only the actual owner or a configured Staff Manager role may use the batch command.

## Usage
1. Run `/rename all` (optionally set days from 1 to 7).
2. Review the preview and sample handles.
3. Press **Apply nicknames** to start the batch.
4. Check `/rename status job_id:<id>` for progress.
5. Run `/rename restore job_id:<id>` to preview restoring original nicknames.

This build does not modify account usernames and skips Discord-marked bot accounts.
