# EREBUS 6.0 architecture

## Layout

```
index.js                 validated launcher (reads the build label from package.json)
src/index.js             starts the kernel
src/app/kernel.js        bootstrap, wiring, lifecycle
src/app/modules.js       the list of module manifests
src/core/                platform: interactions, registry, jobs, events, sessions, locks, settings, errors, logger, context
src/security/            authz.js (tiers, lanes, archive readers) and policies.js (the command matrix)
src/panels/              definitions, reconciler, privacy validator
src/ui/                  tokens, components, layouts, presentation, text — the design system
src/systems/             feature modules (tickets, moderation, storefront, control center, …)
src/commands/            slash commands (one file each)
src/services/            shared services and 5.x-compatible facades
src/db/                  connection, drivers, migrations 001–025
scripts/                 health, migrate, backup, deploy, quality gates
tests/                   node:test suites and helpers (including a simulated Discord server)
```

## Start-up and shutdown

1. **Configuration.** A token must be present (`DISCORD_BOT_TOKEN`, or the 5.x
   names `DISCORD_TOKEN` / `BOT_TOKEN`). Nothing secret is logged.
2. **Database.** Connect; if migrations are pending on an existing database,
   take a verified backup (`VACUUM INTO`, then `quick_check` and per-table
   row counts on the copy); apply each migration in its own transaction;
   compare row counts afterwards and stop if any table lost rows.
3. **Modules.** Every manifest in `src/app/modules.js` is mounted: component
   routes, job handlers, gateway subscriptions, ready hooks. Every command is
   loaded and validated against Discord's limits and the policy matrix.
4. **Gateway login.**
5. **Ready.** Resolve bot owners; convert 5.x access grants (role names and
   roles carrying Discord's Administrator permission) to role IDs once per
   server; publish commands and read them back; reset jobs a crash left
   running; start the scheduler; run module ready hooks (panel
   reconciliation, temporary-role resume, …).

Shutdown stops the scheduler (waiting for the running batch), then the
gateway, then the database.

## Modules

A module declares what it contributes and requiring it registers nothing:

```js
const mod = defineModule('tickets', { description: 'Support tickets' });
mod.button('ticket', 'claim', handler, { policy: 'staff' });
mod.on('messageCreate', handler, { priority: 10 });
mod.job('ticket.inactivity-sweep', handler);
mod.onReady(resume, { order: 60 });
module.exports = { …, manifest: mod.manifest };
```

The kernel wires every manifest explicitly, so tests and scripts can load a
module in isolation and `/diagnostics` can report exactly what each provides
(35 modules, 88 routes, 10 job kinds, 15 gateway events from modules).

## Interactions

- **Custom IDs** are `e3:<domain>:<action>[:args]`. The router looks up
  `kind:domain:action` and ignores IDs outside the namespace.
- **Authorization never comes from an ID.** A route's `policy` is checked
  against the member before its handler runs; arguments in the ID are data.
- **Confirmation sessions** (`core/sessions.js`) back every high-impact
  action and the control center: the button carries an opaque session ID;
  confirming checks the same person, server, action and target, and consumes
  the session once. Each refusal names its reason (expired, someone else's,
  other server, already used).
- **Claims** (`core/locks.js`) stop double clicks and overlapping runs; each
  claim has its own expiry.
- **Presentation** (`ui/presentation.js`) turns embed replies into
  Components V2 where Discord allows it and never sends the ephemeral flag on
  an edit.
- The runtime gate fails the build if any custom ID written in the source
  (through `cid()` or as text) has no route, and `tests/policies.test.js`
  fails if a route without a policy has not been reviewed: such routes are
  public panel controls or check access in their handlers.

## Authorization

`security/policies.js` is the only place that says who may run a command;
every command and subcommand has an entry, enforced by tests and the gate.

Tiers: Member < Staff < (Moderator | Staff Manager) < Administrator < Owner.
Moderator and Staff Manager are parallel lanes: neither includes the other;
Administrator and Owner include both; a member holding both keeps both. The
`senior` policy means either lane or higher.

Tiers come from identity (bot owners globally; the server owner in their
own server) or from roles saved by ID (`owner.roles`, `admin.roles`,
`manager.roles`, `moderator.roles`, `staff.roles`). Role names grant nothing.
Discord's Administrator permission alone grants nothing. (5.4.1 granted both;
the one-time conversion saves the roles that had access that way.) The automatic
Member role and `@everyone` are filtered out of every tier. Ticket archive
access is separate (owners, Administrators, `ticket.archiveRoles`).

## Managed panels

`panels/definitions.js` describes each permanent panel (rules, store,
support, applications, partnerships, suggestions, giveaways, clips, reviews,
staff, ticket archive). `panels/reconciler.js` keeps the posted message equal
to the current render:

- hash = SHA-256 of design version, renderer version, definition version and
  the canonical component JSON;
- stale when the hash, design version, renderer version or definition version
  differs, the message is not Components V2, or a sync is forced;
- edits in place, reads the message back and compares a fingerprint;
- posts only when the message is gone and repair is allowed (with a nonce, so
  a retry cannot post twice);
- staff and archive destinations must pass the privacy validator first;
- every non-current attempt is written to `panel_deployments`; `audit()`
  reports drift and duplicates without changing anything.

## Scheduler

`core/jobs.js` keeps jobs in SQLite. A job is claimed with a conditional
update before it runs, retried with exponential backoff, and failed after
five attempts; a job whose kind has no handler fails once with a clear error.
At start-up every job left `running` by a crash is reset.

## Gateway events

`core/events.js` attaches one discord.js listener per event and runs module
subscribers by priority, each in its own correlation context. A failing
subscriber is logged and counted and never stops the others; a subscriber may
return `STOP` (AutoMod does after removing a message, so it earns no XP).

## Moderation cases

Every Discord action runs inside a case: opened `pending`, then `applied`
(with Discord's reference) or `failed` (with Discord's reason). The status and
its `case_events` row are written in one transaction. Reason edits, voids and
expiries keep their before and after values. Escalation fires once per
threshold inside the warning window.

## Design system

`ui/tokens.js` holds the colours, tones, marks, limits and the design and
renderer versions. `ui/components.js` builds Components V2 payloads and
refuses anything over Discord's limits; `ui/layouts.js` provides the card,
notice and confirmation layouts. Headings, section titles and footers are
sentence case (capitals written by older code are converted when rendered);
banners are opt-in per server (`design.banners`) and replace the thumbnail
rather than adding to it; no decorative numbering, no emoji in body text.

## Resource use

The target host has about 256 MB of memory and a quarter of a CPU.

- Loading every module, applying every migration and rendering every panel
  takes about 98 MB resident (25 MB heap) before the gateway connects.
- The gateway client keeps at most 100 messages per channel and drops cached
  messages older than six hours (`CACHE_LIMITS` in `src/app/kernel.js`);
  other caches keep discord.js defaults.
- The scheduler takes at most 25 due jobs per tick; transcripts are fetched
  100 messages at a time without caching and capped at 10,000 messages.
- Bulk Discord work runs one item at a time (panel sync under a claim,
  nickname batches with a pause between members); discord.js queues requests
  per route and waits out rate limits.
- `/diagnostics overview` shows the process's current memory use.

## Data

SQLite through `node:sqlite`, `better-sqlite3` or `node-sqlite3-wasm`
(first available, or `EREBUS_SQLITE_DRIVER`). Migrations are append-only;
025 (6.0) only adds tables and nullable or defaulted columns. Tables added in
6.0 include `panel_deployments`, `interaction_sessions`, `command_sync_runs`,
`case_events`, `trusted_users`, `message_templates`, `managed_messages`,
`temp_roles`, `application_events` and `schema_meta`.
