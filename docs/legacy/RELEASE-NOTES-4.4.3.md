# EREBUS 4.4.3 — Setup preview component-limit fix

## Fixed
- Fixed `/setup all` preview construction exceeding Discord's 10-child container limit. The missing-destinations and safety-boundaries details now share one card section, keeping the preview within the documented limit while preserving the full information.
- Kept the setup preview non-mutating: no Discord operations occur until the owner presses **Apply setup**.
- `/setup audit` remains read-only and displays the failed preview run, timeline, and zero applied actions from the prior attempt.

## Upgrade
1. Stop EREBUS and back up the project plus `data/erebus.db`.
2. Upload and extract this release over the project root.
3. Keep the existing `.env` and `data/` directory.
4. Run `npm ci` (or `npm install --no-fund --no-audit`) and start EREBUS with `node index.js`.
5. Confirm startup reports build `4.4.3`, then run `/setup audit` to review the prior preview failure. Only then run `/setup all` to generate a fresh preview.

No database migration is required for this preview-only fix.
