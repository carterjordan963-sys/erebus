# EREBUS 4.4.8 — vouches, setup permissions and ticket archive fixes

## Fixed

- The vouch member selector was acknowledged twice, preventing the next step from rendering. It now performs one update and presents the full five-button star rating before the written-review form.
- Approval mode no longer starts when the review queue is public or has no configured staff/admin viewer. Without a verified private review queue, submissions publish directly.
- Panel media galleries and default thumbnails omit image descriptions, preventing Discord from displaying the ALT affordance. All ten monochrome banners were resized to 640×200 for a slightly shorter header; panel versions were bumped so `/panels sync` replaces older posted versions.
- Vouch panels refresh after a public submission or staff approval, and the transcript archive panel refreshes after a ticket is successfully closed and archived.
- Newly-created ticket categories are now fed back into the active setup plan before the permission pass, so they receive the intended private role overwrites during the same first run.
- `/setup all` creates a missing private `#ticket-transcripts` channel, secures a matched archive channel and syncs its panel. Ticket types remain separate routes (`TICKETS • GENERAL`, `PURCHASE`, `ORDER`, `PAYMENT`, `REPORT`, `PARTNERSHIP`, `OTHER`). Discord does not support nested categories, so they cannot be children of a parent Tickets category.
- Ticket closure now uploads the transcript and ticket metadata to the private archive before deleting the ticket channel. Archive permission or upload failures leave the ticket open and retain the transcript in the database/response.
- The archive panel can publish into a private owner-only channel when no team role exists yet; once configured, recognized staff/admin roles receive access through setup.

## Safety

- No global role permission bitfields or role hierarchy are elevated.
- Ordinary/manual roles and channels are not mass-created or deleted.
- Permission overwrites changed manually after EREBUS last managed them remain untouched.
- Only empty ticket categories positively tracked as EREBUS-created can be removed during reconciliation.

## Verification

- `npm run check`: passed (118 JavaScript files syntax-checked; local imports resolve).
- Focused regression set: 51/51 passed.
- Full `npm test` attempt: 77 passed; 3 test files could not load because this build workspace has no installed `discord.js` package.
- Live Discord interactions have not been exercised in this environment.

## Install

1. Stop EREBUS and back up the project plus `data/erebus.db`.
2. Extract the release over the existing project directory. Keep `.env` and `data/` intact.
3. Run `npm install --no-fund --no-audit` (or `npm ci` when using the lockfile as-is).
4. Run `npm run deploy`, then restart the bot.
5. Run `/setup all`, review the preview and choose **Apply setup**. Confirm the ticket routes and private transcript archive in `/setup audit`.

No database reset is needed. Existing records and ratings are preserved.
