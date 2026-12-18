# EREBUS 6.0.1 — Role icon extension

This is a patch on the existing EREBUS 6.0.0 Discord bot. It does not replace the bot, change the loader, reset configuration, or alter the database schema.

## Included

- Adds `17_Synthetic_Owner.png`: a crowned game-controller outline.
- Adds `18_Partner_Handshake.png`: a clean handshake outline.
- Both assets are 64×64 RGBA PNGs with transparent backgrounds and pure-white artwork, matching the existing role-icon collection.
- Adds automatic role-name mappings for `Synthetic Owner`, `EREBUS Synthetic Owner`, `Partner`, and `EREBUS Partner`.
- Increments the icon application stamp so `/setup all` can recognize the new artwork on roles that match the new mappings.

## Apply

1. Back up the current bot folder and database.
2. Replace the bot source with this patch while keeping the existing `.env` and `data/` directory.
3. Run `npm ci`, then `npm test`.
4. Run `/setup all` with the bot above the target roles and Manage Roles permission. The server must have Discord custom role icons enabled.

No existing role icon is overwritten unless its role name matches one of the two new mappings.

## Scope note

This patch only completes the requested 6.0 role-icon extension. It does not claim that the separate EREBUS website/SellAuth customer-entitlement integration is live or complete. That requires an additional verified integration pass against the actual SellAuth event schema and deployment configuration.
