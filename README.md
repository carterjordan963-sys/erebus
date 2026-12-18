# EREBUS 6.0.3

Community management and seller operations for Discord: tickets and support,
case-based moderation, auto moderation and anti-raid, applications, a
storefront with orders and reviews, giveaways, polls, suggestions, leveling,
welcome flows, role panels, temporary roles, message templates, verified
backups and an owner control center.

6.0 is a rebuild of 5.4.1 on a new platform. 6.0.3 is a compatible maintenance release that hardens ticket closure recovery, adds direct member closure actions, verifies every managed panel against the live Discord message, and applies the refreshed monochrome design system. 6.0.2 added the Synthetic Owner and Partner icons and the review-first website event bridge. Every 5.4.1 command and
subcommand is still there, your database is upgraded in place with a verified
backup first, and your environment variables keep working.

## Quick start

Requirements: Node.js 22.5 or newer (tested on 24.14.1) and a Discord bot.

```bash
npm ci
cp .env.example .env      # then set DISCORD_BOT_TOKEN
npm run health            # offline check: database, migrations, modules, commands
npm start
```

On start EREBUS applies pending migrations (taking a verified backup first),
publishes every command, reads the registration back from Discord, and
reconciles its managed panels.

**Upgrading from 5.4.1?** Read [docs/UPGRADE-AND-RECOVERY.md](docs/UPGRADE-AND-RECOVERY.md)
first. Keep your `.env` and `data/` folder; do not delete the database.

## What changed in 6.0

- **All commands register.** 5.4.1 loaded 30 commands but published only the
  24 on a hidden allowlist. 6.0 publishes all 35 and checks the result.
- **Panels show the current design.** 5.4.1 compared only a version number,
  so a panel could report "ok" while the old design stayed posted. 6.0
  compares content, design and renderer versions, edits in place, reads the
  message back, and records every attempt.
- **Private destinations work.** The transcript archive check no longer
  rejects EREBUS's own role or the owner's roles, and every refusal names the
  exact role or member and the reason.
- **Access by explicit role IDs**, with Moderator and Staff Manager as
  parallel lanes (as in 5.x). Roles that had access in 5.x — by name, or
  through Discord's Administrator permission — are converted once, so nobody
  loses access.
- **Truthful moderation.** Every action is a case; an action Discord refused
  is recorded as failed, never as done.
- **A new design system**, a full owner control center, message templates,
  confirmation sessions for risky actions and a restart-safe scheduler.

Full details: [CHANGELOG.md](CHANGELOG.md), [docs/RELEASE-NOTES-6.0.3.md](docs/RELEASE-NOTES-6.0.3.md), and [docs/RELEASE-NOTES-6.0.0.md](docs/RELEASE-NOTES-6.0.0.md).

## Commands

Run `/help` in your server: it lists exactly the commands you can use there.
Owners and administrators manage everything from `/control`.

| Area | Commands |
| --- | --- |
| Support | `/ticket`, `/support`, `/request`, `/application` |
| Moderation | `/moderation`, `/automod`, `/security` |
| Commerce | `/purchase`, `/vouch` |
| Community | `/giveaway`, `/poll`, `/suggestion`, `/level`, `/starboard`, `/welcome`, `/rules`, `/announce`, `/reminder`, `/voice` |
| Roles | `/access`, `/rolepanel`, `/temprole`, `/rename` |
| Messages | `/template`, `/panels`, `/custom` |
| Administration | `/control`, `/setup`, `/config`, `/staff`, `/server`, `/automation`, `/backup`, `/diagnostics` |

## Useful scripts

| Script | What it does |
| --- | --- |
| `npm run health` | Offline readiness check; prints no secrets |
| `npm run migrate` | Apply migrations with a verified backup (`-- --status` only reports) |
| `npm run backup` | Verified copy of the database (`-- label` to name it) |
| `npm run deploy` | Publish commands and compare the read-back (`-- --check` offline) |
| `npm test` | Full test suite |
| `npm run build` | Static and runtime quality gates |

## Documentation

- [Configuration and hosting](docs/CONFIGURATION-AND-HOSTING.md)
- [Upgrade, backup and rollback](docs/UPGRADE-AND-RECOVERY.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Audit report](docs/AUDIT-6.0.0.md)
- [Feature preservation matrix](docs/FEATURE-MATRIX-6.0.0.md)
- [Test report](docs/TEST-REPORT-6.0.0.md)
- [Acceptance checklist](docs/ACCEPTANCE-CHECKLIST-6.0.0.md)
- [Support guide](SUPPORT-GUIDE.md) and [Seller guide](SELLER-GUIDE.md)
- Website integration: [docs/PLATFORM-INTEGRATION.md](docs/PLATFORM-INTEGRATION.md)
- Earlier releases: [docs/legacy](docs/legacy)

## Security

Never paste the bot token in Discord, chat, screenshots or source control.
Keep it in `.env` or your host's secret settings. Diagnostics, health checks
and logs report the token only as present or missing.
