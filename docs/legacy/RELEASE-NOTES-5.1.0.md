# EREBUS 5.1.0 — Seller Operations Suite

## Storefront and product catalog
- Added a product catalog with unique SKUs, product categories, descriptions, optional HTTPS images, multi-currency prices, active/archive states and stock levels.
- Added product add/edit/archive, inventory adjustment, low-stock summary and private catalog preview tools.
- Added public catalog browsing from the existing purchase panel, product detail cards and a modal checkout request flow.

## Orders and fulfilment
- Added stable ERB order references, private order cards, customer-owned order tracking, order event history and staff order queues.
- Added stock reservation on request, reservation release on unpaid cancellation, and stock commitment when staff marks an order paid.
- Added a guarded lifecycle: requested → awaiting payment → paid → processing → ready → completed, with cancellation/refund states and transition checks.
- Purchase requests open a private ticket in the existing Purchase staff queue; no public ticket categories or extra public ticket panels are created.

## Promos and payment safety
- Added percentage promo codes with expiry and optional use limits.
- Added HTTPS payment-provider links and customer-facing payment instructions.
- EREBUS does not process card payments or independently verify a payment. Staff must verify payments in the provider's dashboard before changing an order to paid.
- Payment instructions reject common requests for card security codes, passwords and recovery phrases.

## Seller operations
- Added `/purchase dashboard`, `/purchase orders`, `/purchase order-update`, `/purchase track`, stock management and product management.
- Added Seller Desk metrics and low-stock visibility to the private Staff Control Room.
- Dashboard totals are separated by currency; different currencies are never combined into one misleading gross total.

## Data and deployment
- Added append-only database migration 018 (`seller_commerce`). Existing ticket, vouch, user, settings and order-independent data are preserved.
- Product records are archived rather than deleted so historical orders retain their product snapshot.
- New slash-command subcommands require `npm run deploy` after updating the project.
- Run `/setup all` to refresh the existing purchase panel and private staff dashboard.

## Verification
- `npm run check`: passed; 128 JavaScript files syntax-checked and local imports resolved.
- Focused regression set: 54/54 passed.
- Full suite: 115 passed; 3 test files could not start because `discord.js` is not installed in the isolated build workspace.
- ZIP archive integrity checked before release.

Live Discord behavior and external payment-provider integration were not tested in this build workspace.
