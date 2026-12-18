# EREBUS 4.4.12 — ticket intake, visible routes and system provisioning

## Ticket fixes
- Replaced the ticket intake modal's unbound `LabelBuilder` usage with standard Discord action rows and text inputs.
- Added per-category `open-ticket` entry channels with one-click buttons for General, Purchase, Order, Payment, Report, Partnership and Other.
- Entry channels are visible and read-only; the resulting ticket channel is still private to its opener, trusted staff and EREBUS.
- Existing category IDs are revalidated at apply time; deleted or invalid categories are recreated instead of leaving stale routes behind.

## Vouch fixes and diagnostics
- `/setup all` now provisions a missing public `#vouches` destination and a private `#vouch-review` queue.
- Review approval is enabled only when the review queue is verifiably private and a configured trusted staff role can access it; otherwise submissions publish directly to the public channel.
- Added `/vouch status` to inspect public-channel send permissions, review queue visibility, trusted staff role names, panel tracking and approval mode.
- Added `/ticket status` to verify all seven category-to-entry-channel routes, channel visibility, bot channel-creation permission and transcript archive privacy/upload access.

## More complete setup
- Missing core destinations are created only after the owner presses Apply: welcome, rules, announcements, purchases, clips, giveaways, suggestions, vouches, tickets, applications, partnerships, application-review, vouch-review and ticket-transcripts.
- When no existing audit destination is identified, a private `#erebus-logs` channel is provisioned and selected as the default log route.
- Seven separate ticket categories and visible read-only entry channels are created or repaired.
- Existing general/party-up chat channels, manual roles, global role permissions and role hierarchy are not rewritten. Existing channels are reused wherever possible.
- Panel synchronization now has an individual timeout and reports a warning so a slow panel does not leave the whole setup run stuck at `applying`.

## Setup verification and interaction diagnostics
- After applying changes, `/setup all` checks each category, its entry-channel parent, member visibility/read-only permissions, the public vouches destination and private transcript archive.
- Panel sync has a 15-second per-panel timeout; slow panel requests are recorded as warnings instead of leaving the setup run at `applying`.
- Unexpected component failures now include a short sanitized error detail in the private response, with credential-like values redacted.
- Large setup previews cap long channel lists and report how many additional destinations were omitted so each card stays within Discord’s text limit.

## Verification
- `node --check` and `npm run check` passed across the project.
- 51 focused ticket, vouch and setup regression tests passed.
- The full test suite ran 96 tests: 93 passed; three test files could not start because `discord.js` is not installed in this build workspace. The bot host installs dependencies with `npm install`.
- No live Discord server was available for end-to-end testing.
