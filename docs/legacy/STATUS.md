# EREBUS 5.3.6 status

- Node.js requirement: >=22.5.0.
- Startup: `node index.js` (Pterodactyl startup file: `index.js`).
- Database: additive migrations; migration 022 adds durable nickname batch/member snapshot tables without altering existing member, ticket, or moderation records.
- Channel access: shared role-based staff access from 5.3.4. Support, Moderator, and Staff Manager can view Main and Support/Assistance; they can type in General, Party Up, ordinary community voice-channel chats, all active tickets, and Staff Chat. Other visible Main/Support channels are read-only unless explicitly configured.
- Individual member DENY overwrites are not the baseline staff access model. Existing bot-managed overwrite recovery remains provenance-checked.
- New `/rename all` previews unique 3–8 character lowercase server nicknames for eligible non-bot accounts who joined in the previous 1–7 days. Owner or Staff Manager confirmation is required.
- `/rename status` reports persisted batch progress; `/rename restore` previews restoring saved original server nicknames.
- Discord bot accounts, members in the configured quarantine role, accounts included in recorded anti-raid incidents, staff, the guild owner, and members above the bot hierarchy are skipped.
- Nickname changes affect server nicknames only, not account usernames. All proposed handles are distinct within the batch and checked against current guild usernames, display names, and nicknames.
- Original server nicknames are saved before changes. Restoration preserves a newer nickname if a member or staff member changed it after EREBUS applied the handle.
- Bot requirements: Manage Nicknames, bot role above the target members, and Server Members Intent enabled in the Discord Developer Portal and in the client.
- Existing `.env` and `data/` files must be preserved during installation.

## Known Discord limitations
- The bot cannot change a user's account username; it can only change the server-specific nickname.
- Discord-marked bot accounts are intentionally excluded from the human-style handle batch.
- Server owner and roles above the bot's highest role cannot be renamed by the bot.
- This ZIP is not deployed to the live Discord server; it must be installed in the hosting panel first.


## 5.3.6 ticket closure request command
- `/request close` posts a customer-facing closure request inside an open ticket.
- The opener or an invited participant can accept the close or keep the ticket open.
- No staff/moderator role ping is sent; only the ticket opener is notified.
- Existing ticket panels are updated on startup to remove the retired close-request button.
