# EREBUS 5.3.4 — Corrected role-based staff access

## Fixed
- Removed the per-member overwrite policy that could block a person even when their Support role had the correct channel allows.
- Legacy member overwrites are restored from EREBUS's recorded original snapshot only when the live state still matches EREBUS's last applied state. Manual edits are preserved with a warning.
- Role assignment now grants access through shared role overwrites, so a newly assigned Support member does not need to be manually added to individual channels.

## Updated access model
- Staff can view Main and Assistance/Support categories, public information channels, all active ticket channels, and designated staff chat.
- Staff can write in General, Party Up, all ordinary community voice/stage-channel text chats, all active tickets, and staff chat.
- Public information panels remain read-only; sensitive logs and operations areas remain private.
- Existing unsynced active ticket channels receive role-level staff overwrites during `/setup all`.
- Newly provisioned public panels are read-only to staff by default.
- Staff Manager/Moderator/Support slash-command authorization remains independently scoped.

## Validation
- Added channel-access policy tests for Main/Assistance visibility, General/Party Up write access, voice chat, all active ticket channels, staff chat, private logs, transcript archives, and legacy member-overwrite cleanup.
- Run the complete suite in the project environment with `npm test` after installing dependencies.
- A live Discord verification is still required after installing and applying `/setup all`.
