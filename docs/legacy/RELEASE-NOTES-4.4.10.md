# EREBUS 4.4.10 — Setup Preview Delivery Fix

## Root cause

EREBUS 4.4.9 split the setup preview into four containers but still placed all four containers inside one Components V2 message. Discord applies the 4,000-character displayable-text limit to the complete message, so the combined payload could still be rejected with `COMPONENT_DISPLAYABLE_TEXT_SIZE_EXCEEDED`.

## Changes

- `/setup all` now sends the four preview cards as four separate ephemeral messages: one initial interaction reply followed by three ephemeral follow-ups.
- Apply and Cancel remain on the fourth preview card.
- Every outgoing card is checked independently and rejected locally if its displayable text exceeds a 3,800-character safety ceiling.
- The preview regression test uses a large synthetic guild plan and verifies the complete text size of every outgoing message, not merely each Text Display component.
- Existing setup planning/apply safety and the preview's explicit confirmation behavior are unchanged.

## Verification

- `npm run check` passed: 119 JavaScript files syntax-checked and local imports resolved.
- Focused Components V2 and setup preview/policy tests passed: 34/34.
- The workspace did not have `discord.js` installed, so live Discord API delivery and the full runtime suite were not executed.
