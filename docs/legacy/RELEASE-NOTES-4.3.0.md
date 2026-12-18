# EREBUS 4.3.0 — Premium quality update

This release focuses on coherent member experience, least-privilege behavior, reliability and preserving existing server configuration. It does not claim to finish every subsystem in the original 30-part product specification; `STATUS.md` remains the authoritative feature matrix.

## Member experience and public surface

- Retired the obsolete public Member information/roles panel. Existing managed messages are updated in place to a clear automatic-access notice; no role claim controls remain.
- Removed the obsolete roles destination from welcome first-step links. Welcome cards now provide only configured Rules and Support links.
- Corrected `/help` to show the actual `/level rank`, `/level top` and `/reminder set` command paths.
- Removed the inaccurate `/upload` compatibility wording: clips are submitted with the Clips panel button.

## Reliability and privacy

- Giveaway winner selection uses cryptographic randomness without replacement; rerolls exclude previous winners.
- Automation cooldowns now honor their configured per-member duration using an atomic SQLite upsert.
- Both message and role-trigger automations honor the automation module switch.
- Automation public messages require an explicit channel; they never guess a destination or fall back to the welcome channel. Missing permissions/action failures are logged instead of silently counted as successful.
- Personal reminders never fall back to a public channel when DMs are disabled.
- Level-up announcements require an explicit level announcement channel and no longer default to the welcome channel.
- Clip submissions are serialized per member, validate the video content type/extension and size, check required channel permissions, and clean up an untracked post if the database write fails.
- Ticket closure saves the transcript before deleting the private channel, then sends the archive after deletion succeeds. A failed deletion keeps the ticket open and gives the transcript privately to staff.
- Ticket participants now have the four permissions EREBUS changes snapshotted and restored on removal. Legacy participant rows without a snapshot require manual review rather than an unsafe blind overwrite.

## Database

- Added append-only migration `012_ticket_participant_overwrites` to add `ticket_participants.previous_overwrite`.
- Existing participant rows remain intact. The new nullable field is not backfilled with guessed permission data.
- No existing server settings, roles, channels, tickets, vouches or backups are deleted by this release.

## Verification

- `node scripts/checkProject.js`: passed; 99 JavaScript files were syntax checked and local relative imports resolved.
- Focused dependency-independent tests: 29/29 passed across ten test files, including secure giveaway draw behavior, automation cooldown timing, the new participant-overwrite migration, role-panel retirement and reminder privacy.
- Full Discord.js-dependent suites and live Discord API behavior remain unverified in this build environment because `discord.js` could not be installed here. Run `npm ci`, `npm run check`, `npm test`, `npm run migrate` and `npm run deploy` on the deployment host, then exercise the private test-guild checklist in `STATUS.md`.
