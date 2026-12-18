# EREBUS 5.2.0 — Support & Community Experience

## Member experience
- Expanded the welcome card into a guided start page with live links to rules, introductions, general chat, the store, highlights, ideas, reviews and support when configured.
- Added clearer first steps, community context and account/payment safety reminders while retaining exactly one allowed member mention and channel-only delivery.
- Expanded the Support panel with a Help Center entry point, the single existing ticket selector, clear routing expectations and account-safety guidance.
- Expanded the Clips panel with live and weekly activity, upload guidance, accepted video formats and content-safety reminders.
- Expanded the Giveaways panel with current live-draw context and fair-entry expectations.
- Expanded the Suggestions panel with pending/review/implemented totals and clearer member expectations.
- Expanded Applications, Partnerships and Transcript Archive panels with clearer privacy, review and fulfilment expectations.

## Support operations
- Added a guild-scoped Help Center with publish/update, browse/search and archive functions for FAQ articles.
- Added reusable staff reply templates with `{user}`, `{staff}`, `{ticket}` and `{server}` placeholders.
- Added first-response targets by priority, durable scheduled reminders and an SLA warning inside tickets when the first-response target is missed.
- Added first-response tracking for normal staff messages and saved replies; automated saved replies count as a staff response and cancel the pending SLA job.
- Added post-close customer satisfaction surveys with one 1–5 rating per ticket.
- Added `/support metrics` for open/unassigned/overdue volume, median first response, closed sessions and satisfaction.
- Expanded the private Staff Control Room with response-target and satisfaction indicators.

## Community and review workflows
- Staff can now add a written response to a suggestion; the response appears on the public suggestion card and is privately sent to its author when DMs are available.
- Added optional safe follow-up role assignment on approved staff, partnership or creator applications. Only normal, non-managed roles below the bot's highest role may be assigned.
- Application decisions are now scoped to the current guild, review channel and original review message.
- Suggestion status and response updates are scoped to the current guild to prevent cross-server record access.

## Compatibility and safety
- Added append-only migration `019_support_experience` for ticket first-response/SLA fields, suggestion staff responses, Help Center articles, saved replies and ticket feedback. Migration is idempotent and preserves existing records.
- Existing 5.1.0 seller catalog, stock, orders, coupons and payment configuration remain intact.
- Preserved the single public ticket selector and seven private staff-only ticket queues.
- No numbered panel section headings have been reintroduced. Existing managed panels receive new versions and are refreshed by `/setup all`.
- Saved reply messages disable implicit mention parsing. Welcome messages retain one explicit member mention.

## New commands
- `/support faq`, `/support faq-add`, `/support faq-list`, `/support faq-remove`
- `/support macro-add`, `/support macro-list`, `/support macro-remove`, `/support reply`
- `/support metrics`, `/support sla`
- `/suggestion respond`
- `/application set-role`, `/application roles`

## Verification
- Static project quality check, focused support migration tests and support workflow/security tests passed in the build workspace.
- The complete test suite was attempted. Three test files could not load because `discord.js` is not installed in the isolated build workspace; these are environment load failures, not passing tests.
- No live Discord or production support-SLA test was performed.
