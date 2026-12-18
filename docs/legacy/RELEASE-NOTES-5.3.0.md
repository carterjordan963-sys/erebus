# EREBUS 5.3.0 — Ticket Lifecycle & Buyer Outreach

## Automatic ticket closing
- Open tickets that go quiet now receive one inactivity warning in the ticket after a configured number of quiet hours, and close automatically after a second configured window if nothing replies.
- Administrators configure both windows with `/ticket inactivity`; running it without options shows the current windows and behaviour. Setting the warning window to `0` disables automatic closing entirely.
- The automatic close follows the same transcript-first contract as staff closes: the HTML transcript is delivered to the verified private archive before the channel is deleted, and if the archive is missing or unsafe the ticket stays open and is retried on the next sweep.
- Any message from the member or staff resets the warning, so an active conversation is never touched. A closed ticket still triggers the private satisfaction survey, and every automatic close is written to the audit log with the transcript message count.
- The sweep runs as a persistent, self-rescheduling scheduler job per guild with a single pending instance, so restarts cannot duplicate it. A ticket whose channel was already deleted is reconciled closed instead of being warned.
- The archive safety check used by staff closes was extracted into one shared helper, so staff closes and automatic closes can never drift apart in how they verify the private archive.

## Buyer outreach
- Every `/purchase order-update` now attempts a plain-language DM to the buyer: what changed, the order reference, the product, quantity and total, plus the staff note when one was provided.
- A completed order adds a quiet invitation to leave a review in the configured vouches channel, so buyers whose ticket was already closed still hear about the finish and can respond publicly.
- DM failures are logged and never block the order workflow, the ticket status card or the audit entry.

## Staff tooling
- `/ticket transcripts` accepts a `member` option to filter the paginated history to one opener, with matching totals and page counts.
- The Control Center Tickets section now reports the current automatic-closing windows and no longer claims that inactivity closure and satisfaction surveys are missing.
- A voice XP session entry is now cleared when a member leaves the guild while connected, preventing an unbounded map entry for members who never disconnect.

## Reliability
- Added one guarded JSON reader (`src/utils/safeJson.js`) and switched member-facing and operational readers to it: polls, giveaway requirements, application answers, automation conditions/actions, AutoMod configuration in the Control Center and backup snapshot payloads. A corrupted database row now degrades to its fallback instead of crashing an interaction.
- Fixed a shipped test that expected sixteen control-center module switches; the test now enforces the real contract: exactly the seven systems whose event paths honour their switch, with unique keys.

## Compatibility
- Added append-only migration `020_ticket_inactivity` (one column plus one index). All existing tickets, products, orders, vouches, articles and settings are preserved; the migration is idempotent.
- Existing interaction IDs, panel keys and command names are unchanged. Run `npm run deploy` once so Discord learns the new `/ticket` options, then restart; `/setup all` is not required for this release.
