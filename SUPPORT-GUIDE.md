# EREBUS Support & Community Guide

This guide covers the new support tools in 5.2.0. The seller suite from 5.1.0 is unchanged.

## Publish Help Center articles

Use `/support faq-add` with a short slug, a title and a clear answer. Slugs are stable identifiers made from letters, numbers and hyphens. Adding an article with an existing slug updates that article. Use `/support faq-list` to review current articles, `/support faq` to search, and `/support faq-remove` to archive an article. Archived articles disappear from member browsing while existing ticket records remain unchanged.

Members can open the existing Support panel and select **Browse help articles**. The bot displays a private list of available articles. The same panel retains the one public ticket selector and its seven staff-only ticket routes.

## Create saved staff replies

Use `/support macro-add` with a slug, title and message. The message can include:

- `{user}` — ticket opener mention text (mention parsing is disabled)
- `{staff}` — staff member mention text (mention parsing is disabled)
- `{ticket}` — ticket record number
- `{server}` — server name

Use `/support macro-list` to view templates, `/support macro-remove` to archive one, and `/support reply` from inside an open ticket to send it. A saved reply sent by staff counts as the first staff response for service metrics and cancels its pending SLA alert.

## Configure response targets

Use `/support sla priority minutes` to change the first-response target for new tickets. Available priorities are low, normal, high and urgent. The built-in defaults are 24 hours, 4 hours, 60 minutes and 15 minutes respectively. The permitted configuration range is 5 minutes to 7 days. Existing tickets keep their already scheduled target; changing a priority on a ticket recalculates the pending target when the ticket has not received a first response.

When a target is missed, EREBUS posts a staff-facing warning inside the ticket. The bot does not automatically close, reassign or publicly expose overdue tickets.

## Customer feedback and metrics

After a ticket is successfully archived and closed, EREBUS attempts to DM the opener a 1–5 star rating request. A ticket accepts one rating. Members with DMs disabled may not receive the prompt; the ticket still closes and its transcript remains archived.

Use `/support metrics` or the Staff Control Room to review open and unassigned requests, overdue first responses, median first-response time, closed sessions and customer satisfaction. Metrics are based on data recorded from the 5.2.0 deployment onward; older ticket rows do not have historic response timestamps.

## Suggestion and application follow-up

Staff can use `/suggestion respond` to attach a written response to a suggestion. The public suggestion card updates and EREBUS privately notifies the author when possible.

Administrators can optionally use `/application set-role` to select a normal follow-up role for approved staff, partnership or creator applications. EREBUS refuses Administrator, managed, @everyone or roles at/above the bot's highest role. With no role configured, application review still works as before.

## Automatic closing for inactive tickets

Use `/ticket inactivity` to inspect or change the automatic closing windows. `warning_hours` is how long a ticket stays quiet before EREBUS posts one warning in the ticket. `close_hours` is how long it stays quiet after that warning before the ticket closes itself. Both accept 0–336 hours, warning hours `0` disables the whole feature, and only administrators can change the values.

The automatic close archives the HTML transcript to the private ticket archive before the channel is removed, exactly like a staff close. If the archive is missing or unsafe, the ticket stays open and the sweep retries later. Any message from the member or staff resets the warning and the countdown. The satisfaction survey is still sent after an automatic close.

## Buyer status notifications

When staff move an order with `/purchase order-update`, EREBUS sends the buyer a private message describing the new state, the order reference, the product and the total, plus the staff note when one exists. A completed order also points at the configured vouches channel for a public review. Buyers with DMs closed simply miss the message; the ticket card and audit log remain the record of truth.

## Setup and deployment

The new support database migration runs automatically on startup. Keep the existing `.env` and `data/` folder. Run `npm run deploy` to register the new `/support` subcommands and updated application/suggestion commands. Then restart and run `/setup all` to refresh versioned permanent panels in place. Review the setup preview before applying.
