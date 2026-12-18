# EREBUS 4.4.1 — Server-specific setup and ticket routing

This update builds on the 4.4.0 guided setup loader.

## What changed

- Setup no longer applies role names or colors based on reference screenshots. It preserves every existing role name, color, permission bit and hierarchy position.
- No Payment Management, Admin, or other screenshot-only role is created or assumed. The payment-specific role selector and automatic role inference are retired.
- `/setup all` previews separate categories for each ticket type. On Apply, it creates only the missing ticket categories and saves each route.
- New tickets are created under the category matching their selected request type.
- Existing channels are reused and permission-audited. Setup does not create ordinary channels, delete channels, or create/delete roles.
- Managed panel thumbnails now use section-specific monochrome cosmic banner artwork.
- Existing AutoMod/security settings are preserved; first-time safe defaults are initialized as before.

## Ticket categories

- `TICKETS • GENERAL`
- `TICKETS • PURCHASE`
- `TICKETS • ORDER`
- `TICKETS • PAYMENT`
- `TICKETS • REPORT`
- `TICKETS • PARTNERSHIP`
- `TICKETS • OTHER`

The bot needs Manage Channels to create missing ticket categories. Categories are created only after the setup preview is explicitly applied.

## Upgrade

Replace the existing loader files with this release, install dependencies with `npm ci`, run the normal migration and command deployment steps for your host, then run `/setup all` and review the preview before applying.
