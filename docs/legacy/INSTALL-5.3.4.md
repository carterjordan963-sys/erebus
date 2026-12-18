# EREBUS 5.3.4 — corrected staff role-based access

## What this update corrects

The previous 5.3.3 policy applied individual user-specific channel overwrites to every staff member. Those member overwrites could deny Send Messages even when the member's Support role had an allow. That caused newly assigned Support members to need manual channel additions. This release removes that per-member policy layer and uses role-based channel permissions instead.

## Intended staff access

For the configured trusted staff roles (Erebus | Support, Erebus | Moderator, Erebus | Staff Manager, and any other explicitly detected/configured trusted staff role):

- **View:** Main and Assistance/Support category content, public server information channels, all active ticket queues/ticket channels, and staff chat.
- **Write:** General, Party Up, all ordinary community voice/stage-channel text chats (private staff/moderation/security voice rooms remain excluded), all active ticket channels, and staff chat.
- **Read-only:** Public information/panel channels such as rules, announcements, clips, suggestions, vouches, applications, purchase information, and ticket-entry panels unless the owner has separately configured a channel-specific exception.
- **Restricted:** Staff logs, security/operations areas, and other explicitly private channels remain restricted. Transcript archive access follows the existing role-specific read-only policy.

This is role-based: a person newly assigned the `Erebus | Support` role should inherit the role's channel access without being added individually to every channel. Moderation and Staff Manager command permissions remain separately scoped; channel access does not grant every slash command.

The server may use different category labels. Setup detects Main category aliases (`Main`, `Main Channels`, `Main Server`, `Community`) and support category aliases (`Assistance`, `Support`, `Support Channels`, `Support Center`, `Help Desk`, `Help`). Review the `/setup all` preview to confirm that the actual categories were detected.

## Important Discord permission note

Discord combines permissions from all of a member's roles. A separate role can still grant a conflicting permission, and Administrator bypasses channel overwrites. The setup preview/audit should be reviewed for non-owner Administrator assignments and unrelated role allows. EREBUS does not silently remove global role permissions.

## Install

1. Stop the bot in Pterodactyl.
2. Download a backup of the current project and a separate backup of the `data/` directory/database.
3. Upload this ZIP to `/home/container` and extract it over the current project files.
4. Preserve the existing `.env` and `data/` directory. Do not replace them with `.env.example` or a blank database.
5. Confirm Node.js 22.5+ (Node.js 24 is suitable) and set startup to `node index.js`. Keep the existing `node_modules` folder; if it is missing or startup reports a missing package, run `npm ci` from the project root.
6. Start EREBUS and let the additive migrations complete.
7. Run `/setup all`, review the preview, and press Apply setup.
8. The setup restores old EREBUS-managed per-user overwrites only when the live overwrite still matches the exact state EREBUS last applied. If someone manually edited that member's overwrite after EREBUS, it is preserved and a warning is shown.
9. Test with a real account that has only `Erebus | Support`: verify Main and Assistance category visibility; posting in General, Party Up, voice chat, tickets, and staff chat; and read-only behavior in public panels.
10. Test an account with Support plus Member/Customer roles to confirm no unexpected conflicting role overwrite exists.

## What this update does not do

- It does not modify the live server by itself; it changes the bot source.
- It does not rename, delete, move, recolor, or recreate existing roles or channels.
- It does not remove Administrator from roles or members. Administrator must be removed manually from non-owner accounts if they should be restricted.
- It does not add individual users to channels. New access comes from role overwrites.
- It does not open logs or security channels to all staff.

## Rollback

Stop the bot and restore the backed-up source files. The source update makes no destructive schema change. Preserve the current database unless you are reverting to an older bot release that cannot read newer records; take a fresh backup before any database rollback.
