# EREBUS 6.0.2 — implementation and verification report

## Base and preservation

- Base: EREBUS 6.0.0 source archive, with the existing compatible 6.0.1 role-icon extension carried forward.
- Runtime contract remains Node.js >=22.5.0, discord.js 14, and the existing SQLite abstraction.
- Existing commands, systems, configuration model, migrations, and database path are retained. This release adds one module and one additive migration; it does not reset or replace the database.
- The loader is not included or modified. No live Discord guild structure, roles, channels, or permissions were changed during this build.

## Implementation in this release

- Added `platformIntegration` as a first-class module in the existing manifest-driven module registry.
- Added an authenticated website event-feed endpoint backed by the website's existing verified SellAuth webhook inbox.
- Added cursor pagination and a persisted bot cursor to avoid repeatedly ingesting the same page and to drain backlogs over subsequent polling cycles.
- Added bot-side event-ID deduplication and a bounded field allowlist. Raw webhook payloads and sensitive values are not retained in the bot inbox.
- Added monochrome staff-only event alerts. They explicitly require staff review and do not claim payment verification, assign customer roles, or fulfill Synthetic orders.
- Added matching Synthetic Owner and Partner transparent white role icon assets and mappings within the existing EREBUS icon set.

## Verification actually run

- `npm run check` — PASS; 205 project JavaScript files syntax-checked and local imports resolved.
- `node --test tests/platformIntegration.test.js` — PASS; 2 focused tests.
- Migration 026 in-memory schema smoke test using Node's built-in SQLite — PASS.
- `node --check` on the website backend — PASS.
- `npm ci --ignore-scripts --no-audit --no-fund` — timed out in this environment. Dependencies could not be installed, so the full existing test suite and runtime build gate were not run.

## Not live-verified / owner configuration required

- No Discord token, live guild, staff alert channel, website deployment URL, SellAuth webhook secret, or production sync secret was available here. No live Discord message or deployed API request was made.
- Set the shared `EREBUS_PLATFORM_SYNC_SECRET` in both server-side environments, plus the bot API URL and private alert-channel ID, as documented in `PLATFORM-INTEGRATION.md`.
- The website currently stores signed SellAuth events but does not supply an official Synthetic seller fulfillment API contract. The bridge is therefore an event-review workflow only; automated Synthetic key delivery, paid entitlements, customer-role assignment, and loader authentication remain intentionally unimplemented.
- Verify the SellAuth account's permitted product/payment configuration and official Synthetic reseller/fulfillment terms before accepting live orders.
