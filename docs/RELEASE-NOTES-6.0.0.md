# EREBUS 6.0.0 — Release notes

6.0 rebuilds EREBUS on a new platform while keeping everything 5.4.1 did:
every command and subcommand, every stored row, every environment variable.
Upgrade with [UPGRADE-AND-RECOVERY.md](UPGRADE-AND-RECOVERY.md).

## Fixed

- **All commands register.** 5.4.1 published only 24 of its 30 commands;
  `/automation`, `/config`, `/custom`, `/server`, `/starboard` and `/voice`
  now appear. Publishing is validated first and read back after.
- **Panels show the current design.** A panel is updated whenever its
  content, design or renderer changed — not only when a version number moved
  — edited in place, read back and recorded.
- **Private channels pass the privacy check** when they are private,
  including a transcript archive that EREBUS's own role and the owners' roles
  can see. A refusal names the role or member and the exact reason.
- **Moderation is truthful.** A Discord action that fails is recorded as a
  failed case with Discord's reason, and the reply says nothing changed.
- **Locks no longer cancel each other**, and jobs interrupted by a crash
  resume at the next start.
- **Owner access is scoped correctly.** Server owners are owners of their own
  server only, never global bot owners.

## New

- **Owner control center** (`/control`): 32 pages of live status and
  settings — an overview, then moderation, auto moderation, security, roles,
  channels, logging, welcome and onboarding, verification, tickets,
  applications, reports and appeals, automation, community, leveling,
  giveaways, suggestions, events, utilities, access tiers, owners and trust,
  permission audit, server analytics, backups, integrations, diagnostics,
  advanced configuration, managed panels, role panels, message templates,
  command registration and module switches. Each screen belongs to the person
  who opened it and expires after 30 minutes.
- **Access by role ID** (`/access map`, `unmap`, `list`, `explain`), with
  Moderator and Staff Manager as parallel lanes.
- **Moderation**: cases with a full change history; `/moderation void`,
  `unwarn`, `profile`, `lock`, `unlock`, `slowmode`, `nick`, `softban`;
  escalation that fires once per threshold, with exempt roles.
- **Message templates** (`/template`): create, edit, preview, duplicate,
  placeholders (`{server}`, `{member_count}`, `{owner}`), publish anywhere,
  update every copy in place, re-post deleted copies, per-copy status.
- **Role panels** (`/rolepanel`) and **temporary roles** (`/temprole`).
- **Diagnostics** (`/diagnostics`): command sync history, scheduler,
  gateway subscribers, recent errors, memory, database integrity.
- **Trusted users** for anti-nuke (`/security trust-add`, `trust-remove`,
  `trust-list`).
- **Restore confirmation**: a backup restore is applied through a
  confirmation bound to the owner, the server and the backup.

## Changed

- **Access comes from role IDs only.** 5.4.1 also granted access by role
  *name* (a role called "Moderator", for example) and gave its admin level to
  anyone with Discord's Administrator permission. At first start, 6.0 saves
  the roles that had access in either way as explicit EREBUS roles, once per
  server and recorded in the audit log, so nobody loses access. After that,
  renaming a role or giving a role Discord's Administrator permission grants
  nothing until the role is mapped with `/access map`.
- **New design system**: graphite surfaces, distinct status colours,
  sentence-case headings, no decorative numbering or emoji, one image at most,
  banners only if a server turns them on (`design.banners`). Every panel and
  control center page is checked against Discord's Components V2 limits.
  Reviews, welcome messages, ticket messages and staff cards follow the same
  rules. A review posted by 5.4.1 keeps its layout when it is approved or
  declined.
- **Smaller message cache** for small hosts: at most 100 messages per channel
  (discord.js keeps 200), and cached messages older than six hours are
  dropped. Delete and edit logs show the text of recent messages only; for
  older ones they say the message was not cached.
- `/help` lists only the commands the person can use.

## Known limitations

- **Not yet run against a live Discord server.** All Discord behaviour is
  exercised against a simulated server in the tests. Run the live steps in
  [ACCEPTANCE-CHECKLIST-6.0.0.md](ACCEPTANCE-CHECKLIST-6.0.0.md) after
  upgrading; that list also explains each item not fully verified.
- **Control center screens opened before the upgrade** stop working; reopen
  `/control`. Permanent panels and their buttons keep working.
- **Deleting a template is permanent.** Messages already posted from it stay
  as they are, but the template cannot be restored; recreate it or keep a
  duplicate.
- **`{member_count}` in a template** changes the rendered copy as the server
  grows, so `/template update` edits those copies whenever the count has
  changed.
- **Banner art** exists for some panels only; panels without art keep their
  icon when banners are on.
- **`/control` and `/setup`** are shown by Discord only to members with the
  Administrator permission, as in 5.4.1. To let an Owner-tier role without it
  use them, allow that role for these commands in Server Settings →
  Integrations.
- **Node.js's built-in SQLite driver** prints an "ExperimentalWarning: SQLite"
  line at start (seen on Node.js 24.14.1). It does not affect behaviour.
