# EREBUS 4.4.4 — Rules, Purchase Center, Vouches and Staff Archive

## Included

- **Server Rules:** a permanent branded panel with editable rule text, default rules, private preview, publish, and reset commands.
- **Purchase Center:** an availability panel managed by `/purchase`. Set its state to Available, Temporarily Down, Maintenance, Coming Soon or Sold Out. Add custom status copy, description and an optional HTTPS store link. The link button only appears while status is Available.
- **Vouches:** a public vouch panel with aggregate ratings and a browse view. Individual submissions now appear as branded embeds with the existing Reviews banner. `/vouch panel` publishes the public panel. `/vouch review-channel` optionally routes new entries to a private moderation queue; approved entries are copied to the public vouches channel even if those channels differ.
- **Ticket transcript archive:** `/ticket transcripts` lists all ticket records in pages and shows which have saved transcripts. Every newly closed ticket is stored before its channel is deleted, then optionally copied to the private archive channel. `/ticket transcript id:<number>` retrieves a specific HTML transcript. The `ticketTranscripts` panel displays archive statistics and has a private archive shortcut.
- **Staff workspace:** `/staff dashboard`, `/staff member`, `/staff tickets`, paginated `/staff transcripts`, `/staff pending`, `/staff note`, `/staff notes`, `/staff logs`, and `/staff publish`. The staff command includes a member summary (moderation cases, private notes, approved vouches and roles) and quick-access review/archive buttons.
- **Panel artwork:** uses the original EREBUS black-and-white cosmic banner collection already in `assets/banners/`, with full-width media galleries. The off-theme purple concept images are not part of this build.
- **Privacy:** the Staff and Ticket Transcript panels must be in channels where @everyone cannot view and at least one configured staff/administrator role can. Ticket-close transcript posting also refuses a public destination.

## Migration and preservation

- Migration `015_vouch_publication` adds nullable published-channel/message fields and an index to the existing `vouches` table.
- Existing tickets, transcripts, vouches, settings, panels, roles and channels are preserved.
- No server roles or channels are created, deleted, renamed or re-permissioned by these features.
- Rule and purchase configuration is stored in the existing `guild_settings` table.

## Install

1. Stop the bot and back up the full project directory plus `data/erebus.db`.
2. Extract this ZIP into `/home/container`, replacing application files. Keep `.env` and `data/`.
3. Run `npm ci` (or `npm install --no-fund --no-audit` if the host uses its existing package setup).
4. Run `npm run deploy` to publish the new slash commands.
5. Start EREBUS. Startup applies migration `015_vouch_publication` automatically.
6. Publish the rules panel with `/rules publish channel:#rules`, purchase with `/purchase publish channel:#purchase`, and vouches with `/vouch panel channel:#vouches`.
7. Configure staff review with `/vouch review-channel channel:#staff-vouch-review`, or run `/vouch review-channel` with no channel to publish directly.
8. Bind the private transcript archive with `/panels bind panel:ticketTranscripts channel:#ticket-archive` and sync it with `/panels sync panel:ticketTranscripts`.
9. Publish the staff panel with `/staff publish channel:#staff`. This command refuses channels visible to @everyone.

## Verification boundary

The static project gate syntax-checked **113 JavaScript files** and resolved all local imports. **51 focused test cases passed** across the dependency-independent suite. Three additional test files could not load because `discord.js` is not installed in this build workspace. This release has not been tested against the live Discord guild; verify slash-command sync, private channel permissions, banner rendering, vouch approval/publication and transcript archive delivery before production use.
