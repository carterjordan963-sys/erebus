# Configuration and hosting

## Requirements

- Node.js 22.5 or newer. Tested on 24.14.1; the target host's 24.23.0 has
  not been tried. Node prints an "ExperimentalWarning: SQLite" line when it
  uses the built-in `node:sqlite` driver; it is harmless.
- Memory: EREBUS uses about 98 MB before it connects to Discord and bounds
  its message cache (100 messages per channel, dropped after six hours). Use
  under a live gateway has not been measured; on a host with about 256 MB,
  check the memory line in `/diagnostics overview` after the first day.
- discord.js 14.28.1 (pinned by `package-lock.json`).
- A Discord application with a bot user.

## Environment variables

Set them in `.env` (copy `.env.example`) or in your host panel. Every 5.4.1
variable keeps its meaning.

| Variable | Required | Meaning |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | yes | Bot token. `DISCORD_TOKEN` and `BOT_TOKEN` are accepted too, in that order. A leading `Bot ` is ignored. |
| `DISCORD_CLIENT_ID` | no | Application ID; decoded from the token when empty. |
| `DISCORD_OWNER_IDS` | no | Comma-separated user IDs with the global Owner tier. When empty, the application's owner or team members are used. Server owners are never added to this list. |
| `DISCORD_GUILD_ID` | no | Limit command publishing to one server. |
| `EREBUS_COMMAND_SCOPE` | no | `guild` (default: publish to each server) or `global`. |
| `DATABASE_PATH` | no | Database file. Default as in 5.x: `data/erebus.db`, or `/data/erebus.db` when a writable `/data` exists (hosts that run from `/home/container` always use the project's `data/`). |
| `EREBUS_BACKUP_DIR` | no | Where verified backups go. Default: `backups/` next to the database. |
| `EREBUS_RECONCILE_INTERVAL_MINUTES` | no | How often managed panels are checked for drift; 5–1440, default 30. |
| `EREBUS_SQLITE_DRIVER` | no | Force `node`, `better` or `wasm`. Default: the first that loads. |
| `LOG_LEVEL` | no | `debug`, `info` (default), `warn` or `error`. |
| `LOG_FORMAT` | no | `text` (default) or `json`. |
| `EREBUS_ICON_URL`, `EREBUS_BANNER_URL` | no | HTTPS images for legacy templates; anything else is ignored. |

Never put the token in Discord, chat, screenshots or source control.
`npm run health`, `/diagnostics` and the logs report it only as present or
missing.

## Discord Developer Portal

Gateway intents used: Guilds, Guild Members, Guild Messages, Message
Content, Guild Moderation, Guild Message Reactions and Guild Voice States.
Guild Members and Message Content are privileged: enable them on the Bot
page.

Typical permissions for a full installation: View Channels, Send Messages,
Read Message History, Embed Links, Attach Files, Manage Channels, Manage
Roles, Manage Messages, Kick Members, Ban Members, Moderate Members, View
Audit Log, Add Reactions, Connect and Move Members. Keep the EREBUS role above
every role it manages and below the server owner's trusted roles. Do not grant
Administrator to cover a missing permission: EREBUS reports exactly which
permission it lacks, per channel.

## Access setup after install

- The server owner and bot owners have the Owner tier automatically.
- Map roles to tiers with `/access map` (or the Access page of `/control`):
  Owner, Administrator, Staff Manager, Moderator, Staff.
- `/access explain` shows any member's tier and why.
- Ticket archive readers are set separately (`ticket.archiveRoles`, in the
  tickets settings); Administrators and Owners can always read it.
- Upgrading from 5.x: roles that had access in 5.x — staff roles recognised
  by name, and roles carrying Discord's Administrator permission — are
  converted to role IDs once per server at first start. Check the result with
  `/access list` and remove any you do not want with `/access unmap`.
- `/control` and `/setup` are shown by Discord only to members with the
  Administrator permission (as in 5.4.1). To let an Owner-tier role without it
  use them, allow the role for those commands in Server Settings →
  Integrations → EREBUS. EREBUS still checks the tier on every use.

## Running on a host panel (Pterodactyl and similar)

- Upload and extract the ZIP so `index.js` and `package.json` are at the top
  of the server folder (for example `/home/container`).
- Startup command: `npm start` (or `node index.js`). Do not start
  `src/index.js` directly: the root launcher validates the install first.
- Keep `.env` and `data/` between updates. They are not in the ZIP.
- Install dependencies with `npm ci` (or the panel's install step).

## Running on your own machine or a VPS

```bash
npm ci
cp .env.example .env
npm run health
npm start
```

Under a process manager, run `npm start` from the project folder and send
SIGINT or SIGTERM to stop: EREBUS finishes the running scheduler batch, closes
the gateway and then the database.

## Health and diagnostics

| Where | What |
| --- | --- |
| `npm run health` | Offline: token present, database, migrations, integrity, modules, commands, policies, jobs without handlers. |
| `/diagnostics overview` | Uptime, gateway, database, scheduler, problems that need attention. |
| `/diagnostics commands` | Last command sync: published versus registered. |
| `/diagnostics jobs`, `events`, `errors`, `database` | Scheduler, gateway subscribers, recent errors, integrity check (owner). |
| `/panels status` | Each managed panel's state in plain words. |
