# EREBUS 5.0.0 — The EREBUS Rework

## Experience redesign

- Rebuilt the shared Components V2 card renderer with a cleaner typographic hierarchy, full-width cosmic artwork, compact branded eyebrow, restrained separators and clearer action placement.
- Removed automatic numeric section labels. Panels now use editorial headings with a small EREBUS mark; there are no `01 / 02` section prefixes.
- Replaced the numbered suggestions process copy with concise plain-language guidance.
- Changed default rules to a clean bullet presentation and normalize legacy numbered custom rules at display time without modifying saved settings.
- Removed numeric step counters from the private vouch selection and rating screens.
- Reworked the welcome field labels so member information reads naturally rather than like a numbered checklist.
- Converted clip, vouch and suggestion follow-up prompts to matching compact Components V2 cards while preserving their existing interaction custom IDs.
- Improved copy and titles across rules, purchases, clips, giveaways, suggestions, vouches, tickets, staff, partnerships, support and applications.
- Expanded the staff control-room panel with open, unassigned and high-priority ticket metrics, oldest open-session age, pending vouches/suggestions/applications, active giveaways and recent AutoMod activity.
- Reorganized `/help` around member tools, community access, staff operations and administrator control.
- Added a card-body safety ceiling before sending Components V2 messages so large custom text cannot exceed Discord's text display or container limits.
- Bumped all active permanent panel versions to refresh existing managed messages in place through `/setup all`.

## Preserved behavior

- Kept the single public ticket selector in the existing support channel and the seven staff-only destination categories.
- Preserved existing ticket, vouch, clip, suggestion, application, giveaway, moderation, automod, backup, reminder, leveling, temporary voice and automation workflows.
- Kept existing button/select/modal custom IDs, database tables, stored settings and ticket permission semantics.
- No database migration, new runtime dependency or slash-command schema migration is required.

## Verification

- Static JavaScript syntax and local-import check passed.
- Regression tests cover unnumbered panel headings, text bounds, staff queue metrics, welcome and vouch labels, and Components V2 quick-submit actions.
- Live Discord rendering and guild permission behavior have not been tested from the build workspace.
