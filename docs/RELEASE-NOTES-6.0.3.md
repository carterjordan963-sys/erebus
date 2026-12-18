# EREBUS 6.0.3 — Maintenance and quality release

This release is a backwards-compatible improvement to the existing EREBUS 6.0 bot. It does not replace the loader, reset the database, or restructure the user's Discord server.

## Ticket system

- The member-facing ticket session message now offers a direct **Request closure** action and, for an opener-originated request, a direct **Withdraw closure request** action. Staff-only claim, priority, note and participant controls remain in the ephemeral staff control view.
- Legacy request/withdraw buttons now call the same permission-checked request lifecycle as the slash commands.
- Provisional transcript cleanup is fail-safe: the bot does not reopen a ticket while an archive message may remain. If Discord refuses deletion or the archive cannot be reached, the ticket stays in `closing` for recovery instead of risking duplicate transcript records.
- Interrupted-close recovery differentiates a positively confirmed deleted archive message/channel from an inaccessible archive. Transient failures and permission errors do not count as deletion.
- Open ticket session panels are compared using their full canonical component tree on startup, rather than a substring in serialized message text.

## Permanent panels and visual system

- All active permanent panels are version-bumped so the reconciler publishes the current design in place. Existing panel messages are edited rather than duplicated.
- The reconciler fingerprints the entire component tree (text, layouts, media, buttons, selects and options) and validates the live message after edits and new posts. A mismatch is retryable, not a successful deployment.
- Read-only panel diagnostics inspect the actual bound message. A deleted message, foreign message, or live component mismatch is no longer reported current solely because stored database hashes match.
- Shared design accents are strict grayscale (white, silver, graphite and black; equal RGB channels). Status meaning is also stated in copy, not communicated by colored accents alone.

## Data and compatibility

- No new database migration is required by 6.0.3. Existing migrations, tickets, transcripts, settings, panel bindings, role IDs and server data remain in place.
- Existing environment variables and startup scripts are unchanged. Keep the existing `.env` and `data/` folder.
- The 6.0.2 website event bridge and role icons are retained. The bridge remains review-only; it does not claim to issue Synthetic licenses or automatically grant customer roles.

## Verification status

- `node scripts/checkProject.js`: passed; 211 JavaScript files syntax-checked and local imports resolved.
- Focused ticket/panel/migration/platform/theme tests: 22 passed, 0 failed.
- Full `npm test`: 190 tests, 156 passed and 34 failed to load because `discord.js` is absent from the incomplete `node_modules` directory. The package registry could not be reached to install it. These are blocked test-file processes, not 34 verified bot-logic defects; however, they still mean the full suite did not pass.
- `node scripts/checkRuntime.js`: blocked by missing `discord.js`.
- Website-event allowlist tests passed (2/2) in the follow-up run; the new monochrome-panel contract tests passed (2/2). Migration 026 is also exercised by the full suite's SQLite-backed migration tests.
- Live Discord deployment, message publication and real guild permissions were not tested.

Do not mark the release production-verified until dependencies are installed with `npm ci`, `npm test`, `npm run build`, migration checks against a copied real database, and live Discord acceptance checks have passed.
