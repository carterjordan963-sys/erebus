# EREBUS 5.3.3 — scoped staff access, ticket lifecycle and transparent role icons

## Staff access and channel permissions
- Support, Moderator and Staff Manager members receive explicit member-level channel overwrites, so role stacking cannot restore send access in ordinary public channels.
- Staff can post in actual ticket channels and the designated staff chat. Moderator and Staff Manager members can also work in explicitly named application/vouch review queues.
- Staff logs, private payment operations and unrelated internal channels remain hidden. Support, Moderator and Staff Manager can view ticket transcript archives read-only; Inner Circle cannot.
- Inner Circle is restricted to concrete open ticket channels and the exact staff-chat channel; ticket category containers, logs and transcript archives remain hidden. New tickets grant Inner Circle per-channel access rather than category-wide access.
- New member-role changes are reconciled automatically; EREBUS restores its managed member overwrites when a member loses their staff roles or leaves.
- The setup report warns about non-owner staff with Discord Administrator, because Discord Administrator bypasses channel overwrites.

## Commands
- Added a central role-specific command access matrix for Support, Staff Manager and Moderator. Existing per-command permission guards remain in place.
- Support receives ticket handling, saved replies, help articles, service metrics and limited staff queue views.
- Staff Manager receives pending-application and suggestion review commands plus support workflows. They can view ticket transcripts read-only, but cannot access staff logs or audit logs.
- Moderators retain moderation and ticket-handling commands and can view ticket transcripts read-only; log and inactivity-configuration commands remain owner-only.

## Ticket lifecycle
- Added a member-facing **Request ticket closure** action. It records who requested closure and when, then notifies the configured staff roles in that ticket.
- The request can be cancelled by the requester or staff. A reply by the requester cancels their pending close request and refreshes the ticket panel.
- Default inactivity policy is now a warning at 23 hours and automatic transcript-first closure at 24 hours total. Any new member or staff message resets the inactivity timer.
- Legacy 48h + 24h default values are migrated to 23h + 1h. Custom inactivity settings are preserved.

## Role icons
- Replaced all 16 role icons with white glyphs on transparent 64×64 PNG canvases.
- Reworked the Moderator icon into a clean shield-and-check mark.
- Bumped icon version so `/setup all` can re-upload the revised art when Discord role-icon requirements are met.

## Safety and deployment notes
- Setup changes channel overwrites only; it does not rename roles, delete channels, or change global role permissions. It records the original overwrite state and preserves subsequent manual edits.
- The server owner and explicitly named Owner role are exempt from the member-level access policy. Review the Owner role membership before applying.
- Any non-owner account holding Discord Administrator remains unrestricted by channel overwrites until its Administrator permission is removed manually.
- Discord custom role icons depend on the server's `ROLE_ICONS` feature and EREBUS having Manage Roles and suitable role hierarchy.
- Keep the existing `.env` and `data/` database files when installing this update.
