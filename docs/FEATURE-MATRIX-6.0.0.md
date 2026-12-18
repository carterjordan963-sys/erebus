# EREBUS 6.0.0 — Feature preservation matrix

How every 5.4.1 feature carries into 6.0. "Preserved" means the same commands,
controls and stored data keep working; "Extended" means preserved plus new
capability; "Rebuilt" means the behaviour is kept but the implementation was
replaced. Nothing was removed.

## Command surface

Compared by extracting every command and subcommand name from both releases.

| | 5.4.1 | 6.0.0 |
| --- | --- | --- |
| Commands loaded | 30 | 35 |
| Commands registered in Discord | 24 (hidden allowlist) | 35 (all, read back after publishing) |
| Subcommands | 165 | 204 |
| 5.4.1 commands or subcommands missing in 6.0 | — | none |

New commands: `/access`, `/diagnostics`, `/rolepanel`, `/template`, `/temprole`.
New subcommands: `/moderation lock, unlock, slowmode, nick, softban, unwarn,
void, profile`; `/panels status`; `/security trust-add, trust-remove,
trust-list`. Commands that 5.4.1 loaded but never registered now appear:
`/automation`, `/config`, `/custom`, `/server`, `/starboard`, `/voice`.

## Features

| Feature | 5.4.1 | 6.0.0 | Status | Evidence |
| --- | --- | --- | --- | --- |
| Tickets: intake, categories, claim, close requests, transcripts, inactivity, SLA | Yes | Same flows and controls; archive privacy check gives reasons | Preserved | ticket*, supportExperience, supportWorkflowSecurity tests |
| Support articles and FAQ | Yes | Same | Preserved | supportExperience tests |
| Applications (staff, partnership, appeal) | Yes | Review history (`application_events`) | Extended | simulatedFlows, deploymentAndApplicationOpen, supportWorkflowSecurity tests |
| Moderation: ban, kick, timeout, warn, history, cases | Yes | Pending → applied/failed cases, case events, void, reason history, profile, lock/slowmode/nick/softban | Extended | moderation tests |
| Warning escalation | Yes | Fires once per threshold; exempt roles | Extended | moderation tests |
| Auto moderation | Yes | Same rules; runs first and stops later handlers on removal | Preserved | automod tests |
| Anti-raid / anti-nuke / panic | Yes | Explicit trusted users (`/security trust-add`, `trust-remove`, `trust-list`) | Extended | simulatedFlows (raid, audit-log attribution, containment, trusted users), engagement (thresholds), serverAudit tests; audit-log timing needs a live server |
| Server logs | Yes | Same destinations, one per kind with a default; role events get their own destination and fall back to the channels destination used in 5.4.1; the control center reports missing or unusable destinations | Extended | simulatedFlows tests |
| Storefront, products, orders, payment settings | Yes | Same; payment settings stay owner-only | Preserved | sellerCommerce tests |
| Reviews / vouches | Yes | Same flow; new reviews are posted as cards, and reviews posted by 5.4.1 keep their layout when decided | Preserved | simulatedFlows, vouchFlow, ratings, vouch* migration tests |
| Giveaways, polls, suggestions, reminders, announcements | Yes | Same; restart-safe jobs | Preserved | engagement tests |
| Leveling and rewards | Yes | Same; Member role protected | Preserved | engagement, rolePolicy tests |
| Starboard, temporary voice, custom commands, automation | Loaded, not registered | Registered and usable | Restored | engagement tests (starboard, custom commands, automation), policies tests, runtime gate; temporary voice: runtime gate only |
| Welcome, automatic Member role | Yes | Same settings; the welcome message is a card | Preserved | simulatedFlows, setupPolicy, channelAccess, authz, integrity tests |
| Guided setup, repair, run journal | Yes | Same | Preserved | setup* tests |
| Server backups and restore | Yes | Restore is applied through a confirmation session bound to the owner, server and backup | Extended | backupModel, features6 tests |
| Nickname batches and handles | Yes | Staff Manager lane | Preserved | nickname* tests |
| Role icons | Yes | Same | Preserved | roleIcons tests |
| Managed panels (11) | Version-number check | Hash/design/renderer reconciliation, read-back, deployment journal | Rebuilt | panelsReconcile, renderer tests |
| Verification and member-information panels | Retired in 5.x | Kept retired; old messages cleaned up | Preserved | panelsReconcile tests |
| Staff panel | Yes | Adds live giveaways, AutoMod incidents (24h), satisfaction | Extended | featurePanels tests |
| Control center | Yes | 32 pages with live data and controls, bound to the session that opened them | Rebuilt | renderer, platform tests |
| Access control | Role names and IDs | Explicit role IDs, parallel Moderator / Staff Manager lanes, one-time 5.x conversion | Rebuilt | authz, commandAccess tests |
| Message templates | — | Create, edit, preview, duplicate, placeholders, publish, update in place, re-post deleted copies | New | features6 tests |
| Role panels | Table only (unused) | Toggle / single / limited modes, required role | New | simulatedFlows tests, runtime gate |
| Temporary roles | — | Restart-safe expiry | New | features6, simulatedFlows tests |
| Diagnostics center | Partial | Commands sync history, jobs, panels, database, events | Extended | staffAccessDiagnostics, features6 tests |

## Data

| Data | 6.0 handling |
| --- | --- |
| Every 5.4.1 table and row | Kept. Migration 025 only adds tables and nullable or defaulted columns; row counts are compared before and after. |
| Settings keys | Read unchanged; 5.x role-name grants and roles carrying Discord's Administrator permission converted to role IDs once per server (recorded). |
| Panels and their messages | Reused in place; detected as needing an update and edited, not re-posted. |
| Cases | Historical cases read as `applied` (what 5.4.1 recorded). |
| Pending jobs | Kept and resumed; kinds without a handler fail once with a clear error instead of looping. |

## Environment

All 5.4.1 variables keep their meaning: `DISCORD_BOT_TOKEN` (also
`DISCORD_TOKEN`, `BOT_TOKEN`), `DISCORD_CLIENT_ID`, `DISCORD_OWNER_IDS`,
`DISCORD_GUILD_ID`, `DATABASE_PATH`, `LOG_LEVEL`, `EREBUS_ICON_URL`,
`EREBUS_BANNER_URL`. The default database location is unchanged. See
[CONFIGURATION-AND-HOSTING.md](CONFIGURATION-AND-HOSTING.md).


## 6.0.3 follow-up verification notes

| System | 6.0.3 change | Verification scope |
| --- | --- | --- |
| Ticket closure UI | Member request/withdraw actions in the session message route to permission-checked lifecycle handlers; staff actions remain ephemeral. | Static source gate and targeted source-contract tests passed; live Discord interaction not run. |
| Ticket archive recovery | Provisional archive receipts are retained when cleanup is uncertain; recovery only treats Discord's explicit unknown-channel/unknown-message responses as proof of deletion. | Recovery classification unit tests added; live Discord deletion/recovery not run. |
| Ticket panel refresh | Open ticket messages compare the full canonical component tree and update stale designs in place. | Static syntax/import gate passed; live Discord read-back not run. |
| Permanent panel reconciliation | Full canonical fingerprint; edit/create read-back must match before success is persisted. | Focused fingerprint unit tests passed; reconciler integration tests unavailable because `discord.js` dependencies were not installable. |
| Permanent panel audit | Fetches the bound Discord channel and message; deleted/foreign/stale messages are identified. | Static syntax/import gate passed; live Discord audit not run. |
| Visual design | Global permanent panel accent tokens are monochrome and all active panels are versioned for in-place refresh. | Content/design hash changes on release; actual guild panel refresh not run. |
