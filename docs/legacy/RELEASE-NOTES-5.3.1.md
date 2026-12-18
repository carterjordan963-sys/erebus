# EREBUS 5.3.1 — compact welcome restoration

- Restored the small welcome card: one direct member ping, a short “Welcome to EREBUS” embed, and the new member's avatar.
- Removed the oversized banner, channel-link buttons, member statistics, extra sections and timestamp from join welcomes.
- Kept custom welcome text and placeholder interpolation, capped to a short greeting.
- Welcome channel setup now requires only View Channel, Send Messages and Embed Links; Attach Files is no longer needed for welcomes.
- Preserved channel-only delivery, one allowed member mention, and the existing duplicate-delivery protection.
