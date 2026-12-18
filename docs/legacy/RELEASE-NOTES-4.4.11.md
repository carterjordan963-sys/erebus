# EREBUS 4.4.11 — Ticket Routing and Vouch Reliability

## Ticket categories and routing

- Prevents multiple ticket types from reusing the same saved category ID. Duplicate and cross-mapped saved routes are rejected and rebuilt against their own category name.
- Resolves each ticket type against its own `ticket.categories.<type>` setting and creates that exact category when the setting is missing, stale, or points to another type. It never chooses a category by channel order or position.
- Verifies the new ticket channel's parent category before completing the open workflow. If Discord does not confirm the intended parent, the bot removes the misplaced channel and reports the failure rather than leaving it in an arbitrary location.
- Makes empty ticket category headings visible and read-only to members. Individual ticket channels remain private through explicit `@everyone` denies and opener/staff/bot allows.
- Moves existing open tickets into their matching type categories during `/setup all` using `lockPermissions: false`, preserving ticket-specific participant and staff overwrites.
- Tracks categories created during ticket-open recovery so setup reconciliation can identify them later.

## Vouch flow

- Rebuilt private vouch steps with standard ephemeral embeds and component rows rather than changing a private interaction message between Components V2 and legacy payload types.
- Retains the member picker, five 1–5 star buttons, and written review modal.
- Uses standard Discord modal action rows for the review inputs.
- A review queue is used only if the configured channel still exists and is verified private to trusted staff. A stale, missing, or public review queue falls back to the configured public vouches channel rather than trapping submissions.

## Verification

- Static quality gate: passed; 119 JavaScript files syntax-checked and local imports resolved.
- Focused tests: all 35 tests passed across setup policy, vouch flow, ticket lifecycle, and related regression coverage.
- Full test suite: 83 passed; 4 test files could not load because `discord.js` is not installed in this build workspace.
- Live Discord testing: not performed. After installation, run `/setup all` and review the changes before pressing Apply. Then test one ticket of each type and one vouch submission.
