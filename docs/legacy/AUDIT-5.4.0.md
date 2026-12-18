# EREBUS 5.4.0 engineering audit

The source of record was the supplied EREBUS 5.3.6 archive. Its package manifest, loader, changelog, and migration chain identified the release. The archive included source and assets without a deployed database, live guild snapshot, or client screenshots.

## Baseline findings

| Area | Finding in 5.3.6 | Release result |
| --- | --- | --- |
| Build and test suite | The static gate passed. The full suite passed 190 of 200 tests. Windows path handling broke nine mocked tests, and one deployment test expected 5.3.4 | Added a runtime build gate and corrected the platform and metadata assertions |
| Ticket closure | Staff could propose closure. The four member-initiated slash command paths and durable history were absent | Added the commands and migrated active legacy requests into shared history |
| Inactivity and archive | A delayed warning could postpone the deadline. Closure had separate implementations, and late activity or an upload failure could complicate retry | Shared the close path, added the deadline recheck and durable retry state, and recorded successful archive receipts |
| Staff access | Role-based grants existed. Setup granted archive visibility to staff and made voice connection changes. Member role changes could trigger legacy overwrite repair | Scoped the role policy, separated archive roles, and moved individual repairs into owner-reviewed setup flows |
| Managed messages | Exported panel constants could be enumerated as panels. A transient message-fetch error could cause a duplicate | Separated definitions from metadata, tightened missing-message handling, and serialized reconciliation |
| Interaction feedback | Stale controls could be ignored. Unexpected errors included diagnostic strings in member replies | Added stale-control feedback and kept diagnostic detail in logs |
| Credential handling | One redaction pattern retained token-shaped text | Removed the entire token match and added regression coverage |

## Offline verification

The build registered 30 command modules with 24 published slash commands, 81 interaction handlers, and 11 active managed panels. It validated the published payloads and panel control IDs and applied 24 migrations to a scratch SQLite schema. The runtime gate passed with Node’s SQLite driver and the WebAssembly fallback.

The test suite passed 212 of 212 checks on Node 24.14.1. Coverage includes duplicate requests, stale request buttons, requester and queue authorization, cancellation and approval ordering, failed notification recovery, archive-before-delete behavior, transcript upload failure, the 23-hour warning and 24-hour boundary, and a late reply during automatic closure. A pre-upgrade test database verified preservation of existing tickets and transcripts and the migration of both historical request types.

Role tests ran each of the three staff roles independently on an offline guild fixture. They checked Main and Assistance visibility, writable chat and active tickets, private archive isolation, existing voice permissions, and the handling of matching and manually changed member overwrites. The source-level result applies to the fixtures. The [Discord permission reference](https://docs.discord.com/developers/topics/permissions) documents the overwrite order used by the live diagnostics.

## Coverage and live review

The [runtime inventory](docs/INVENTORY-5.4.0.md) lists the command tree, controls, active panels, jobs, and database objects. The [changed-file list](docs/CHANGED-FILES-5.4.0.md) records the exact archive delta. Existing moderation, messaging, onboarding, commerce, applications, vouches, and community modules remain in the package and share the updated rendering, panel reconciliation, and interaction behavior where they use those services.

Live command deployment, mobile layout, role ID mapping, voice rooms, older member denies, third-party services, and the full per-interaction acceptance pass require the owner’s test guild or deployment. Custom roles, stacked grants, existing channel exceptions, and private threads need effective-permission review in that guild. The owner’s report identifies known member-overwrite provenance and preserves unknown or changed entries for review.

The 16 white role icon assets and an unlabeled preview are included. Each icon is a distinct 64×64 RGBA image with transparent pixels and white visible pixels. The Verified asset reaches the left and right image boundaries. See the [role icon manifest](docs/ROLE-ICONS-5.4.0.json) for dimensions, alpha bounds, and exact name mappings. Live upload depends on the guild’s role-icon feature and the bot’s role hierarchy.
