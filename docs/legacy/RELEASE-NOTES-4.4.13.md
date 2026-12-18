# EREBUS 4.4.13 — single ticket selector, staff-only queues and vouch panel repair

## Ticket layout corrected
- Restored the intended design: one public ticket selector in the existing `#tickets` channel. Members choose a type once; the resulting private ticket channel is created under the matching staff-only category.
- `/setup all` no longer creates public `#open-ticket` child channels or ticket panels inside the categories.
- The seven queues are private to configured trusted staff and administrators. The ticket opener receives explicit access only to their own ticket channel.
- Ticket creation validates the exact category name and route; it never chooses an arbitrary category from channel order or a stale ID. Existing misplaced open tickets are moved with participant overrides preserved.
- Old EREBUS-created `#open-ticket` channels recorded in setup settings are locked to staff and their tracked EREBUS panel messages are removed. The channels themselves are not deleted.

## Vouch panel repair
- Removed invalid Unicode symbol values passed as custom emoji objects from the vouch panel (and the purchase link button). The star glyphs remain as ordinary button text.
- Bumped the vouch panel version so `/setup all` replaces the previously rejected panel message.
- Setup verification reports whether the tracked vouch panel was actually fetched after synchronization.

## Additional setup improvements
- Added a private `#staff-center` destination and staff dashboard panel for queue counts and staff shortcuts.
- Setup continues to provision missing core destinations, private application/vouch review queues, ticket transcripts and an audit log destination when missing.
- Keeps general and party-up chat writable, informational panels read-only for members, and existing roles/global role permissions untouched.
- Adds regression tests for single-selector layout, staff-only categories, safe legacy-entry retirement and vouch panel emoji payloads.

## Verification
- `npm run check` and focused setup/ticket/vouch regression tests were run on this package.
- This workspace does not contain the installed `discord.js` dependency, so integration tests requiring it and live Discord end-to-end tests could not be completed here. Install dependencies on the bot host before restarting.
