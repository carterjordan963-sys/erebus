# EREBUS — Persistent Project Brain
**Purpose:** This file is the durable project context for any AI/dev session working on EREBUS, especially Codex in the local Windows workspace.

**Last consolidated:** 2026-12-15  
**Owner:** The user  
**Brand:** EREBUS

> Read this file before inspecting, planning, or changing the project. Treat it as the current project brief, not as permission to make destructive changes. Verify the actual repository and current state before acting. If code contradicts this document, inspect and report the discrepancy rather than blindly overwriting either.

---

## 1. How to work with the owner

The owner wants the assistant to act as the actual developer and carry work through—not merely produce prompts, generic plans, or claims that something is done.

Communication preferences:
- Be direct, practical, and clear. The owner is not expected to know developer terminology.
- Explain what you are doing and what you need access to in plain language.
- Do not claim a feature is built, tested, deployed, secure, or working unless you actually verified it.
- Avoid generic filler, enormous speculative plans, and repeatedly asking for information already in this file or the repository.
- Make tangible progress: inspect files, implement, run tests, fix issues, and summarize exact outcomes.
- Do not silently invent APIs, prices, product behavior, credentials, license rules, or deployment details.
- If a required detail is unknown, investigate the code/docs or ask one focused question.
- Keep a changelog and update this file as important decisions or verified facts change.
- Do not call the owner by name unless asked.

The owner has spent months developing the EREBUS idea and does not want to explain it from scratch every time. This file is the continuity layer for a separate Codex session. It is not literally the same live ChatGPT conversation or a transfer of the model's entire internal memory.

## 2. Business and product identity

EREBUS is the owner's brand and customer ecosystem for selling/reselling third-party gaming software/tools.

Confirmed current product:
- **Synthetic** — a Rocket League bot/product managed by a third-party seller/provider.
- The owner says they have access to the product's keys and related seller resources.
- The owner's goal is to sell this product through the EREBUS customer experience.

Important distinctions:
- EREBUS is the brand/storefront/customer ecosystem.
- Synthetic is the current Rocket League product/provider system.
- The EREBUS Discord moderation bot is a separate project/system. It is not the product being sold.
- A separate AI had been working on a new desktop loader, but the owner later said they had nothing / the previous work was lost or incomplete. Treat loader source availability as **unconfirmed** until the local workspace is inspected.
- The owner wants the website, backend, licensing/customer account flow, loader integration, and Discord systems to work as one coherent ecosystem.

Do not assume the owner is the original developer or publisher of Synthetic. Verify reseller authorization and the provider's permitted distribution terms before launch.

## 3. Existing SellAuth store

A SellAuth store already exists:
- `https://erebusshop.mysellauth.com`
- The owner prefers SellAuth / MySellAuth because it is free/easier to start with.
- The owner wants a custom EREBUS theme that matches the Discord server and broader brand identity.
- The owner wants their own polished EREBUS website/storefront experience, even if checkout or product delivery routes through SellAuth or the provider's website.

Do not assume which SellAuth features are available on the owner's plan. Confirm current plan capabilities and official docs before implementation. In particular, do not assume custom domains, checkout APIs, webhooks, or advanced integrations are available on a free plan.

Before accepting payments for game cheats/tools, verify SellAuth's current acceptable-use rules and the payment processor's rules for the exact product category. Do not build around an assumption that the provider/payment processor permits every cheat or bot.

## 4. Desired customer ecosystem architecture

Target architecture (proposed; validate against available APIs and existing code):
1. **EREBUS website/storefront** — brand, product information, customer account entry, help, status, policies, and purchase routing.
2. **Payment/checkout provider** — initially investigate SellAuth as preferred option.
3. **EREBUS backend** — trusted server-side source for customer identity, orders, entitlements, fulfillment state, and audit records.
4. **Synthetic/provider licensing** — source of truth for provider-issued keys/licenses, if an officially supported integration exists.
5. **Desktop loader** — customer sign-in and license/session validation against the EREBUS backend, then any provider-authorized product handoff.
6. **EREBUS Discord bot** — support/community, customer verification or roles, ticketing, and administrative operations.

Principles:
- The website/backend should own EREBUS customer accounts, orders, and EREBUS-side entitlements.
- Synthetic/provider system remains the authority for its own issued licenses and product-specific license state.
- Do not copy provider keys into public frontend code, browser storage, Discord messages, logs, or the loader binary.
- Never put secrets, API tokens, signing keys, database credentials, or webhook secrets in client-side HTML/JS or a shipped loader.
- Verify payment server-side using signed webhooks or a documented server-to-server API. Never trust a browser redirect or a client-side “payment successful” flag.
- Make fulfillment idempotent: retries, duplicate webhook deliveries, and repeated button clicks must not issue duplicate keys or duplicate entitlements.
- Record order state transitions and fulfillment attempts.
- Support refunds, chargebacks, cancellations, expiration, and manual review according to verified provider/payment rules.
- Do not invent a Synthetic endpoint, webhook, SDK, API schema, or bot command. Discover the actual supported integration first.
- If no official API/webhook exists, implement a safe manual fulfillment/admin workflow rather than pretending automation exists.
- Do not build stealth, anti-cheat evasion, game-security bypass, or evasion features. Keep work to legitimate commerce, account/licensing, support, and authorized product access.

## 5. Website: existing work and visual direction

A partial static website was previously reviewed. Files known from that earlier review:
- `index.html`
- `products.html`
- `product.html`
- `login.html`
- `dashboard.html`
- `status.html`
- `terms.html`
- `privacy.html`
- `404.html`
- `README.md`
- `robots.txt`
- `sitemap.xml`

Earlier review reported that a shared `assets/` directory (stylesheets, JavaScript, fonts, icons/images) was missing from the supplied package. No Discord bot source was included in that website package. This is historical information only; inspect the current local workspace to establish what is actually present.

A recent local workspace path was mentioned:
`C:\Users\gtre3\.deepai-code\scratch\2026-12-15-yo-so-for-the-past-9c20fd46\erebus\site\index.html`

This path may be stale or machine-specific. Search the current workspace rather than assuming it exists.

The older website content reportedly described EREBUS as a Discord moderation bot product, with Solo/Network/White-label licenses and Stripe. That is obsolete for the new business direction and must not be retained as the storefront's product positioning unless the owner explicitly asks to restore it.

Visual direction:
- Dark, premium, minimal, modern, clean.
- Black/charcoal with white/silver typography and restrained accents.
- Hazy/frosted-glass surfaces, subtle translucency, soft gradients, tasteful blur, refined shadows, gentle motion.
- iOS-inspired polish, but do not imitate Apple branding or make the UI cluttered.
- Responsive on desktop, tablet, and mobile.
- The owner likes the existing clean direction and wants the hazy/frosted-glass treatment.
- Avoid generic template styling, excessive neon, emoji overload, random all-caps labels, giant paragraphs, clutter, and unnecessary animation.
- Keep performance and accessibility in mind; reduced-motion support and readable contrast matter.
- Use a consistent design system: spacing, type scale, colors, radii, surfaces, buttons, forms, states, and responsive breakpoints.

Pages/features to audit and implement as appropriate:
- Home/landing page
- Product catalog and product details
- Sign-in/account area if a secure backend exists
- Customer dashboard/orders/licenses/downloads if supported by real data
- Status/support
- Terms, privacy, refund/cancellation policies (must reflect actual business and legal requirements; do not invent legal claims)
- 404 and basic SEO metadata/sitemap/robots
- Checkout flow routed through the verified provider
- Admin/customer-support operations, preferably protected server-side

No fake testimonials, fake user counts, fake sales numbers, fake status, fake reviews, or placeholder “working” buttons.

## 6. EREBUS Discord bot — separate project

The owner has a separate existing Discord bot called EREBUS and previously wanted a complete premium rebuild/overhaul, not a small update or cosmetic recolor.

Version history mentioned:
- v5.4.1 in an earlier project brief.
- v6.0.0 in a later project/runtime discussion.
The actual installed source and version must be checked before making changes.

Owner's core constraints:
- Audit the existing bot before changing it.
- Preserve working functionality, user/server data, server configuration, database content, command behavior, IDs, and compatible configs.
- Preserve `.env`, database files, package-lock, server IDs, role IDs, channel IDs, and existing hosting arrangements unless a verified migration or owner-approved change requires otherwise.
- Use database migrations for schema changes; back up before migrations.
- Never wipe/reset the database to make tests pass.
- Do not overwrite existing config defaults on startup.
- No duplicate listeners, conflicting handlers, fake stats, placeholder buttons, broken interactions, or data that disappears after restart.
- Existing Discord server already has categories, channels, and roles. Do not auto-rebuild, delete, rename, move, or replace these. Audit and recommend; apply structural/permission changes only after explicit owner approval and show exact proposed changes first.
- Avoid adding unnecessary hosting requirements. If a dashboard already exists, improve it; otherwise prioritize a strong in-Discord control center.

### 6.1 Bot design direction

The Discord bot should reflect the EREBUS brand:
- Elegant, dark, restrained, modern, powerful.
- Clean hierarchy and compact information.
- No emoji overload, excessive caps, generic giant paragraphs, or repetitive “01/02/03” layouts.
- Discord cannot literally render website CSS blur/glass. Approximate the identity using polished native Discord components, Components V2 where supported, consistent embeds, buttons, selects, modals, and layouts.
- Centralized rendering/message engine, reusable templates, placeholders/previews, and persistent managed messages that update in place instead of creating duplicates.

### 6.2 Admin control center sections previously requested

- Overview: bot status, modules, warnings, missing permissions, incidents, moderation activity, tickets, member count, security/system health.
- Moderation
- Auto Moderation
- Security
- Roles
- Channels
- Logging
- Welcome/Onboarding
- Verification
- Tickets
- Applications
- Reports/Appeals
- Automation
- Community
- Leveling
- Giveaways
- Suggestions
- Events
- Utilities
- Server Analytics
- Backups
- Integrations
- Diagnostics
- Advanced Configuration

### 6.3 Systems/features previously listed

- Server structure and permission audit, including dangerous permissions:
  Administrator, Manage Server, Manage Roles, Manage Channels, Manage Webhooks, Ban Members, Kick Members, Moderate Members, Mention Everyone.
- Moderation cases with unique IDs, logs, hierarchy safeguards, escalation, and audit trail.
- Auto moderation.
- Anti-raid / anti-nuke / panic mode, with real protective logic; no fake CAPTCHA verification.
- Role panels.
- Welcome and onboarding flows.
- Verification.
- Ticket system with categories:
  - General Support
  - Member Reports
  - Staff Reports
  - Appeals
  - Partnerships
  - Applications
  - Technical Support
  - Custom categories
- Ticket transcripts, participant permissions, close requests, and secure privacy.
- Applications/forms.
- Reports and appeals.
- Independent logging destinations for member, message, server, voice, moderation, bot, ticket, and security events.
- Suggestions, giveaways, events, polls, leveling, vouches/ratings.
- Analytics, backups, diagnostics, integrations, and an admin control center.

Ticket transcripts must remain private. Do not weaken access checks merely to make a test pass.

## 7. Known technical environment and historical runtime issue

Historical host/runtime details:
- Pterodactyl-style hosting panel.
- Node.js v24.22.2.
- `discord.js` `^14.28.1`.
- `node-sqlite3-wasm`.
- Database path reported as `/home/container/data/erebus.db`.
- Root entry point `index.js`.
- Startup command reported:
  `cd /home/container && if [ -f package.json ]; then npm install --no-fund --no-audit; fi && exec node ${STARTUP_FILE}`

Historical error:
`Error: Cannot find module '../User'`

Require stack began in:
`node_modules/discord.js/src/structures/interfaces/TextBasedChannel.js`

Reported call sites included:
- `src/panels/reconciler.js` around line 328
- `src/services/audit.js` around line 27
- `src/systems/tickets.js` around line 417

Likely cause suspected at the time: incomplete/corrupted `node_modules/discord.js` installation. `npm ci --no-audit --no-fund` was recommended, not destructive DB changes.

A later restart log reportedly showed:
- root loader start
- `discord.js runtime verified`
- database migrations through `025_platform_foundation`
- integrity check passed
- modules 35
- routes 88
- jobs 10
- events 15
- commands 35
- command verification 35/35
- scheduler started
- Ready in about 2.6 seconds

However, the original message-send error was **not conclusively proven fixed**. Do not treat “Ready” as proof that all sends, panels, tickets, and interactions work. Reproduce and test the affected flows.

Never delete the database, `.env`, or `package-lock.json` as a casual troubleshooting step. Do not permanently patch `node_modules`; fix the dependency installation/lockfile/source issue properly.

## 8. Loader and customer authentication

A new desktop loader was part of the intended ecosystem, but its current code/status is unknown. Inspect local files and ask for the repository/source only if it is genuinely absent.

Expected legitimate loader responsibilities:
- Customer sign-in.
- Secure session handling.
- License/entitlement check through EREBUS backend.
- Display clear status and helpful errors.
- Handle logout, revoked/expired license, and support links.
- Avoid storing long-lived secrets in the client.
- Use HTTPS and server-side authorization.
- Do not trust local client flags or locally stored “licensed=true” values.
- Do not implement anti-cheat bypass, stealth, injection, process tampering, or evasion functionality.

The owner previously described a desired loader aesthetic: black/white theme, modern, clean, simple, restrained gradient, dynamic but smooth animation, subtle glassy/frosted surface inspired by modern iOS design. The loader should match the website and EREBUS identity.

Do not assume the previous AI's loader work is available. Inspect first.

## 9. Integration and security rules

- Read official current documentation for SellAuth and the Synthetic provider before coding integrations.
- Ask the owner for seller API docs, webhook docs, permitted fulfillment process, or a test environment if required. The owner has said they have keys/resources, but no API specification or integration credentials have been confirmed in the context available here.
- Never ask the owner to paste production secrets into chat. Use local environment variables or a secrets manager and explain how to configure them safely.
- Validate webhook signatures and timestamps; reject invalid requests.
- Use idempotency keys and database constraints to prevent duplicate fulfillment.
- Apply least-privilege permissions to Discord bot tokens and backend credentials.
- Protect admin routes with server-side authorization.
- Rate-limit authentication and sensitive endpoints.
- Log security-relevant events without leaking secrets or full license keys.
- Keep customer personal data minimal and protect it.
- Use HTTPS in production.
- Provide backups and a rollback plan before migrations/deployments.
- Avoid destructive migrations and irreversible actions without explicit owner approval.

## 10. Development workflow for Codex

At the beginning of a session:
1. Read this file completely.
2. Inspect the actual workspace/repository tree and identify all projects (site, backend, bot, loader, deployment).
3. Read `README`, package manifests, lockfiles, environment example files, schema/migrations, and current git status.
4. Identify what is real, what is missing, and what differs from this brief.
5. Do not overwrite or delete files before understanding their role.
6. Produce a concise audit of current state and the single most valuable next implementation step.
7. Then continue into actual implementation where safe; do not stop at an audit unless a missing credential/API/owner approval blocks the next step.

For every meaningful change:
- Make a small, coherent change.
- Run the relevant formatter, linter, type check, unit/integration tests, build, and/or smoke test available in the repo.
- Report exact commands and pass/fail results.
- If tests cannot be run, state why.
- Update README/config examples/migrations as needed.
- Update `CHANGELOG.md` or a suitable development log with date, change, files, tests, and unresolved issues.
- Update this context file when a decision or verified fact changes.
- Keep changes reviewable; avoid massive untested rewrites.
- Use git commits if the repository is already under git and the owner has authorized/expected that workflow. Do not reset or force-push.

## 11. Project status — known, unknown, and needs verification

### Confirmed from prior conversations
- Brand is EREBUS.
- Business is a resale/storefront ecosystem for gaming software/tools.
- Current named product is Synthetic, a Rocket League bot.
- A SellAuth store exists at `https://erebusshop.mysellauth.com`.
- Owner prefers SellAuth as a free/easier starting point.
- Owner wants a custom EREBUS website with dark, premium, frosted-glass styling.
- Owner wants the website, licensing, loader, and Discord systems to fit together.
- There is a separate EREBUS Discord moderation bot with a long rebuild history and preservation constraints.
- Owner wants hands-on implementation, not only advice or prompts.

### Unknown — do not guess
- Whether reseller authorization is documented and what exact terms apply.
- Whether Synthetic exposes an official API, webhook, SDK, or supported bot-based fulfillment interface.
- Exact Synthetic product pricing, durations, SKU mapping, key format, activation rules, HWID rules, and refund/transfer policy.
- Current SellAuth plan entitlements and payment processor acceptance for this product.
- Whether SellAuth webhooks/API are enabled on the owner's account.
- Current website source tree and whether missing assets have since been restored.
- Whether backend source exists.
- Whether loader source exists or was lost.
- Current Discord bot repository/version and whether historical runtime issue is fixed.
- Current database schema, migration state, and backups.
- Production domain, hosting, deployment credentials, and environment variables.
- Current customer/order/license data and any migration requirements.

### First things to inspect locally
- The actual folder opened in Codex.
- Git status and recent commits.
- Website files and assets.
- `package.json`, lockfiles, README files.
- Backend/server source if present.
- Discord bot source and database migration files if present.
- Loader project if present.
- `.env.example` (never print actual `.env` secrets).
- Deployment config, process manager, Docker/Pterodactyl files if present.
- Existing SellAuth configuration/docs supplied by owner.

### Verified on the local Windows machine — 2026-12-15
- The bot is installed at `C:\Users\gtre3\EREBUS` (EREBUS **6.0.4**, Node v22.20.0), with its own SQLite database at
  `data\erebus.db`. It runs from `START-EREBUS.cmd`; `npm run build` (both gates) and `node --test` are green
  (333/333) and the live Discord start passes. See `DEVELOPMENT_LOG.md` for exact results.
- 6.0.4 was installed over 6.0.3 after a verified backup; migration `025_ticket_inactivity_window` applied on start with
  its own verified pre-migration backup. Both `025_*` migration files are intentional in 6.0.4 — they sort before
  `026_platform_event_inbox`, so never "renumber" them without the owner's approval.
- The panel read-back defect is **fixed and confirmed live**: all 10 panels report `UPDATED` with no warnings. Cause was
  Discord reporting a container `spoiler` flag (and optional `accent_color`, generated `id`s) that panels never set;
  the live comparison now ignores exactly those transport defaults and nothing else. `ticketTranscripts` reports
  `PRIVACY_VALIDATION_FAILED` by design (members can read the transcripts channel).
- No git repository in the bot folder.
- No website, backend or loader source exists in this workspace; only the bot is present here. The design reference
  given for the visual upgrade is `https://erebus-preview.vercel.app/#bots` (read-only reference; its placeholder
  stats — e.g. "Another game / Maybe 2 / Never 3 / Soon" — must never be copied).
- The `../User` error was investigated: every discord.js 14.x release declares `node >=18` and requires
  `../User` the same way, so the version or node runtime is not the cause; an incomplete `node_modules` on
  the old host remains the likely cause. Not reproduced locally.
- Historical `/home/container` Pterodactyl hosting is NOT the current local setup.
- The `../User` error was investigated: every discord.js 14.x release declares `node >=18` and requires
  `../User` the same way, so the version or node runtime is not the cause; an incomplete `node_modules` on
  the old host remains the likely cause. Not reproduced locally.
- Historical `/home/container` Pterodactyl hosting is NOT the current local setup.

## 12. Immediate next milestone

Do not attempt to build the entire ecosystem blindly in one pass.

First, establish a truthful inventory of the local workspace:
- What source projects actually exist?
- What language/framework does each use?
- What is complete, partial, broken, or absent?
- Which data/config files must be preserved?
- What can be safely implemented without external credentials?
- Which exact provider docs/permissions are needed for integration?

Then stabilize and deliver in dependency order:
1. Preserve and audit current source/data.
2. Establish the EREBUS website design system and customer-facing storefront.
3. Confirm SellAuth/payment rules and implement verified checkout/order handling.
4. Confirm Synthetic's official fulfillment method; implement automated integration only if documented and authorized, otherwise build manual fulfillment.
5. Implement secure backend accounts/orders/entitlements.
6. Integrate the loader with backend authentication and license validation.
7. Integrate Discord support/customer roles/admin workflows.
8. Test end-to-end purchase → payment verification → fulfillment → account/loader access → support/refund/revocation.
9. Document deployment, backups, monitoring, and rollback.

**Do not promise a complete production launch until each critical path has been tested.**

---

## 13. Session handoff template

At the end of each Codex session, append or update a short section in `DEVELOPMENT_LOG.md` using this format:

```text
Date:
Project area:
What I inspected:
What I changed:
Files changed:
Commands/tests run:
Verified results:
Known failures:
Decisions made:
Owner input needed:
Next exact step:
```

At the start of the next session, read the latest development log entry and verify the current files before continuing.
