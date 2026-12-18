# EREBUS 6.0.3 - setup notes for this PC

Installed at: C:\Users\gtre3\EREBUS

## Status
- Node.js v22.20.0 (project needs 22.5+): OK
- Dependencies installed with `npm ci` (26 packages, all from registry.npmjs.org, no install scripts): OK
- `npm run build` gates: PASS (211 files, 36 modules, 35 commands, 26 migrations, 74 tables)
- `npm test`: 327/328 pass. The one failure ("diagnostics ... latestMigration startsWith 025") also fails
  on an unmodified copy when that test file runs alone, against migration 026. It checks only one digit
  of a migration ID, not the setup on this machine. The release notes say the same release was never
  fully test-verified. (Still failing after the panel fix below: 329/330, same test.)
- `npm run health`: everything OK except the bot token, which is not set yet.

### Fix the failures logged as `READBACK_MISMATCH` after /setup
Run `/panels repair` once as the owner, or `/panels sync` to re-render all panels, and restart the bot.
Details are in the next section.

## History issue from EREBUS_CONTEXT.md, checked here (2026-12-15)
`Cannot find module '../User'` from `discord.js/src/structures/interfaces/TextBasedChannel.js`:
- Every discord.js 14.x release declares the same `engines: node >=18` and requires `../User` the same way,
  so a different discord.js version or Node 24 is not the cause.
- In `node_modules/discord.js/src/structures/interfaces/`, the next folder up is `structures/User.js`. That
  file exists and loads here, and it was never missing from this install.
- Most likely cause: an incomplete `node_modules` on the old Pterodactyl host (interrupted/partial
  `npm install` on top of an existing folder). `index.js` already repairs that with `npm ci`; on a host
  panel, delete `node_modules` and run the install step once, which is not data destruction.
- Not yet reproduced here. To prove it when it happens: `node -e "require('./node_modules/discord.js/src/structures/User.js')"`.

## Panel read-back fix (2026-12-15)
After `/setup`, every panel logged "was posted but Discord read-back did not match the desired payload".
Cause: `src/panels/reconciler.js` compared read-back against `body.components`, which are discord.js
*builder* instances. A builder's own `toJSON()` leaves out API fields (e.g. `spacing: 1`), so the
comparison could contradict itself for any design that Discord adds fields to.
Changed: the comparison now uses the exact serialized payload Discord receives (`message.components[X].toJSON()`),
compares field by field, ignores only generated `id`s and the optional container `accent_color`, and as a
last resort ignores outer array order. Still catches different text, buttons, disabled state, missing or
extra components. The stored content hash (and therefore panel versioning) is unchanged.
Verified: all 11 panels compare equal against their own payload; mutation tests catch each kind of change.
Tests added: `tests/components.test.js` (comparison), suite now 330 tests.

After updating, restart the bot and run `/panels repair` once (owner) to re-publish every panel.

## What you still need to do
1. Discord Developer Portal (https://discord.com/developers/applications) -> your application -> Bot:
   - Copy / Reset the token.
   - Enable BOTH privileged intents: **Server Members Intent** and **Message Content Intent**.
2. Paste the token into C:\Users\gtre3\EREBUS\.env on the line `DISCORD_BOT_TOKEN=`
   (no quotes, no spaces). Never paste it in chat.
3. Invite the bot to your server (OAuth2 -> URL Generator: scopes `bot` + `applications.commands`;
   permissions: View Channels, Send Messages, Read Message History, Embed Links, Attach Files,
   Manage Channels, Manage Roles, Manage Messages, Kick/Ban/Moderate Members, View Audit Log,
   Add Reactions, Connect, Move Members).
4. Run health, then start:
   ```
   cd C:\Users\gtre3\EREBUS
   npm run health
   START-EREBUS.cmd
   ```
   The first start publishes commands to Discord. In the server, run `/setup` (or `/control`) as
   the server owner.

## Daily use
- Start: double-click `START-EREBUS.cmd`
- Stop cleanly: double-click `STOP-EREBUS.cmd` (or Ctrl+C in the running window)
- Backups: `npm run backup`; database = `data\erebus.db`, keep `data\` and `.env` on updates.

## Notes
- PowerShell execution policy for your user was set to RemoteSigned so `npm` works in PowerShell.
- The bot only runs while your PC is on and the window is open. For 24/7 uptime, host it on a VPS
  or a panel (see docs\CONFIGURATION-AND-HOSTING.md).
