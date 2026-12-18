# EREBUS website ↔ Discord integration

This release adds an authenticated, review-first event bridge. The website already verifies SellAuth Standard Webhooks and stores unique event IDs in its SQLite `webhook_events` inbox. The website now exposes a server-to-server read endpoint at `GET /api/integrations/discord/events`; it requires the shared bearer secret and returns a bounded, cursor-paginated event batch. The Discord bot polls that endpoint, deduplicates events in its own `platform_event_inbox` table, persists a received-at/event-ID cursor so backlog pages can be drained across restarts, stores only a small allowlisted summary, and posts an alert to the configured staff channel.

## Configure both services

Generate a long random secret locally (do not paste it into chat). Set the exact same value in the website's server-side `.env` and the bot host's secret settings:

- Website: `EREBUS_PLATFORM_SYNC_SECRET`
- Bot: `EREBUS_PLATFORM_SYNC_SECRET`

Bot settings:

- `EREBUS_PLATFORM_API_URL=https://your-erebus-site.example`
- `EREBUS_COMMERCE_ALERT_CHANNEL_ID=<staff-only Discord text channel ID>`
- `EREBUS_PLATFORM_POLL_MS=60000` (optional; 30 seconds to 15 minutes)

The bot requires outbound HTTPS access to the website. The website endpoint must not be exposed through browser JavaScript. Use HTTPS in production and restrict the alert channel to authorized staff.

## Safety boundaries

- SellAuth signature verification remains on the website; the bot does not accept browser claims or unsigned events.
- Event IDs are unique in the website inbox and deduplicated again in the bot database.
- The bot stores only a small field allowlist; it does not retain raw webhook bodies, email addresses, license keys, passwords, or full payment payloads.
- Alerts are for staff review only. They do not mark orders paid, issue keys, grant customer roles, or trigger Synthetic fulfillment.
- No Synthetic API, webhook, SDK, or fulfillment contract was supplied in this project, so no such integration is fabricated.
- The existing `/purchase` seller workflow remains available. Website events are currently separate inbox alerts, not silently inserted as fully verified native EREBUS orders.

## Upgrade

Keep the existing `.env` and `data/` directory. Back up the bot database using `npm run backup`, replace the application source with this release, install dependencies, and run `npm run health` before starting. The new additive migration creates `platform_event_inbox`; it does not drop or rewrite existing commerce records. Keep the previous release archive available for code rollback. Do not restore an older database over a database that has already received new writes.
