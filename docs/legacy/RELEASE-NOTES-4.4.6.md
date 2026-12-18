# EREBUS 4.4.6 — permissions, panel artwork and setup reconciliation

## Fixed

- Staff and Support command authorization now resolves against the live guild in custom prefix commands and AutoMod exemptions. Moderator/Mod roles receive the moderator access tier.
- Built-in welcome posts contain one explicit ping. Member-join automations aimed at the same configured welcome channel are skipped while built-in welcomes are active, preventing a second arrival announcement in that channel.
- Warning embed accents and warning status colors now use the monochrome bone-white/silver palette.
- Components V2 panels use the original EREBUS monochrome cosmic module banners as full-width media-gallery artwork at the top, rather than square thumbnails. Existing per-module images are retained.
- `/setup all` applies permissions to already-bound panel channels even when they have custom names. Informational channels are view-only to members/non-staff; General and Party-Up remain writable. Conflicting explicit role overwrites are included in reconciliation.
- Setup reruns reconcile stale EREBUS-managed overwrites and old empty ticket categories. The bot restores only overwrites that still match its last recorded state and removes only empty categories that its database proves it created. Manual edits and unrelated server resources are retained.
- Panel relocations remove the prior managed panel message after the new destination is synchronized, when the old channel/message remains accessible.

## Safety notes

- `/setup all` never mass-deletes server roles or regular channels. It does not overwrite permission edits made by a server administrator after EREBUS last touched them. Those changes are reported as preserved for review. This is intentional: the bot cannot safely infer that an arbitrary server object or manual change is disposable.
- Server-owner and Administrator-level privileges remain above the staff/moderator tiers. Staff role access does not grant administrator configuration or destructive server-management privileges.
- The welcome channel receives the built-in greeting only; member-join automation messages to that same channel are suppressed while built-in welcome is enabled. Other automations to other channels or DMs continue to work.

## Verification

- Focused dependency-independent test suite: 41/41 passed.
- `node --check` and `npm run check` results are recorded in `STATUS.md`.
- Full dependency-backed tests and live Discord API behavior still need to be verified on the hosting server because `discord.js` is unavailable in the build workspace.
