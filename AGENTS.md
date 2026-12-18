# Codex instructions for EREBUS

Before doing any work, read `EREBUS_CONTEXT.md` and the latest entry in `DEVELOPMENT_LOG.md`.

## Non-negotiable rules
- Inspect the actual workspace before assuming files, frameworks, APIs, or features exist.
- Preserve existing user data, databases, `.env` files, lockfiles, IDs, server configuration, and working functionality.
- Never delete/reset databases, credentials, lockfiles, or Discord server structure as a shortcut.
- Do not modify or migrate production data without a backup and a clear rollback plan.
- Do not invent provider APIs, payment capabilities, product features, prices, license rules, or test results.
- Keep secrets out of source control, frontend code, logs, Discord messages, and shipped clients.
- Do not implement anti-cheat evasion, stealth, game-security bypass, or unauthorized access functionality.
- For Discord server structure/permissions, audit and propose exact changes first; wait for explicit owner approval before applying them.
- Make real, testable changes. Never claim work is complete unless verified.

## Required workflow
1. Read `EREBUS_CONTEXT.md`.
2. Inspect repository tree, git status, README files, package manifests, lockfiles, migrations, and safe environment examples.
3. Report a concise inventory and discrepancies between the context file and actual code.
4. Choose the smallest high-value safe implementation step and execute it.
5. Run relevant checks/tests and report exact commands and results.
6. Update `DEVELOPMENT_LOG.md` after each meaningful session.
7. Update `EREBUS_CONTEXT.md` when a decision or verified fact changes.

If a missing external API, permission, credential, or owner approval blocks work, explain exactly what is missing and continue with independent work that can safely be completed.
