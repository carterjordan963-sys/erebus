# EREBUS 4.4.9 — setup preview overflow fix

## Fixed

- `/setup all` no longer combines the complete server plan into a single Discord text display. The preview is split across four readable cards: overview/routing, ticket structure/archive, community access, and private access/safeguards.
- Long role, channel, category, and customer-category summaries are capped or summarized instead of overflowing a Components V2 text block.
- The Apply setup and Cancel buttons remain on the final preview card. Setup remains read-only until Apply is pressed.

## Verification

- `npm run check`: passed; 119 JavaScript files syntax-checked and local imports resolved.
- Focused UI and large-server preview regression tests: 10/10 passed.
- Full suite and live Discord API interaction were not run in this build workspace. The dependency installation attempt timed out, so no claim of live-server verification is made.

## Install

1. Stop EREBUS and back up the project plus `data/erebus.db`.
2. Extract this ZIP over the existing project directory. Keep `.env` and `data/` intact.
3. Run `npm install --no-fund --no-audit`.
4. Run `npm run deploy`, then restart EREBUS.
5. Run `/setup all`, review all four preview cards, and press **Apply setup** only after confirming the planned changes.

No database reset or migration is needed.
