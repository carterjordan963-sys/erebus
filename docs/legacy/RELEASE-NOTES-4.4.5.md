# EREBUS 4.4.5 — staff access, channel permissions and setup reconciliation

## Staff role access

- Staff, Support, Helper and Moderator role names are recognized additively, including common team-name variations.
- Staff/Support/Helper roles receive staff workflows. Moderator/Mod/Moderation roles receive moderator-level actions. Administrator configuration remains administrator-only.
- Explicit exclusions let administrators prevent a recognized role name from receiving staff access. The automatic Member role remains protected and cannot be used as a staff role.
- The shared authorization policy is used by command guards and internal ticket, vouch, application, leveling and automation checks.

## Warning and welcome presentation

- Warning accents now use the same silver/white palette as other EREBUS interface elements.
- Staff dashboard and pending review fallback screens use a full-width monochrome EREBUS banner rather than a square thumbnail.
- Join welcomes contain one controlled user mention. Custom welcome text that includes the joining member mention is rendered as plain display-name text to avoid duplicate pings. Delivery remains idempotent per join event.

## Setup permissions and repeat runs

- Public information channels are view-only for members; only the recognized General and Party-Up channel destinations allow member messages and threads. Staff access is granted to recognized trusted staff/admin roles.
- Existing explicit non-staff role overwrites that grant posting in read-only channels are denied. Existing explicit view access for non-staff roles in private staff/payment channels is denied.
- Existing setup-managed overwrites are reapplied on repeat runs. Obsolete tracked overwrites are restored to their saved original state when the current overwrite still matches EREBUS's last applied state.
- Manual edits since the last setup run and uncertain operations interrupted before completion are preserved and reported, not blindly overwritten.
- Only empty ticket categories recorded as EREBUS-created can be removed as obsolete. Manually created resources and older untracked categories are not guessed or deleted. No roles or ordinary channels are created, deleted, renamed or recolored by `/setup all`.
- Managed panel message IDs are reused; upgraded panel messages are edited in place rather than duplicated.

## Validation

- All JavaScript files passed `node --check`.
- Focused role-policy and setup-policy suites passed 19/19 tests at release preparation.
- The full `npm test` run currently cannot execute three suites because `discord.js` is unavailable in the build workspace. The remaining suites exposed a stale test expectation for the retired roles panel version; that expectation has been updated. A dependency-backed full test run and live Discord test remain outstanding.
