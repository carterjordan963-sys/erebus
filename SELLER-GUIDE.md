# EREBUS Seller Desk — Quick Guide

## Prepare the storefront

1. Run `/setup all` and approve the preview so the current purchase panel refreshes in the channel already mapped by setup.
2. Add products with `/purchase product-add`.
3. Configure the provider checkout URL and clear instructions with `/purchase payment-configure`.
4. Set customer fulfilment and refund terms with `/purchase policy`.
5. Set `/purchase status` to `available` when the catalog is ready.

The storefront defaults to unavailable until staff explicitly open it.

## Create a product

Use `/purchase product-add` with:

- `name`: customer-facing title.
- `sku`: unique stock keeping code, e.g. `PACK-001`.
- `price`: decimal string such as `12.99`.
- `description`: exact product/service and what the buyer receives.
- `stock`: remaining quantity, or `-1` for unlimited.
- `category`: grouping such as Digital, Services, Apparel or General.
- `currency`: three-letter currency, e.g. USD, EUR or GBP.
- `image_url`: optional public HTTPS image URL.

Product IDs and SKUs are shown in `/purchase products`. Archive a product instead of deleting it so existing order history remains meaningful.

## Customer flow

Customer opens the purchase panel, browses a listing, reviews the product and submits a quantity, optional promo code and optional note. EREBUS creates an order reference like `ERB-000123`, reserves stock and opens a private ticket in the existing **Purchase** staff category. There is no new public ticket category or extra public ticket panel.

The order is not marked paid automatically. Staff use the payment provider's own dashboard to verify the payment, then update the order. Customers can use `/purchase track` with their reference to check progress.

## Order lifecycle

`requested` → `awaiting_payment` → `paid` → `processing` → `ready` → `completed`.

An unpaid request can be cancelled; its stock reservation and promo use are released. A paid order can be refunded in the order ledger, but stock is not automatically restocked because delivery may already have occurred. Review inventory and use `/purchase stock` deliberately.

Use `/purchase orders` for the recent queue, `/purchase order-update` to move an order, and `/purchase dashboard` for the seller overview. The private Staff Control Room also has a Store orders shortcut and low-stock summary.

## Customer and payment safety

- Describe the exact item/service, total price, delivery expectations and refund terms honestly.
- Use a checkout page from a payment provider you already trust; only HTTPS links are accepted.
- Do not ask buyers to post card numbers, security codes, passwords, account recovery phrases or full bank credentials in Discord.
- Never mark an order paid until the payment has been checked in the provider dashboard.
- Keep buyer discussions and order references in the private Purchase ticket; do not publish private order details in public channels.
