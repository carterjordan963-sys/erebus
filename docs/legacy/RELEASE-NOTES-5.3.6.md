# EREBUS 5.3.6 — customer-approved ticket closure

## Added
- Staff-only `/request close` command with an optional customer-facing reason.
- Separate ticket-channel request message with **Accept & close ticket** and **Keep ticket open** actions.
- Only the ticket opener is notified; no staff/moderator role ping is sent.
- Pending close requests pause inactivity auto-close until the opener responds.
- New activity from the requesting staff member withdraws the request.
- Transcript-first archive and channel close workflow is reused when the opener accepts.

## Changed
- The permanent ticket panel no longer contains a close-request button.
- Startup sync removes the retired close-request control from existing open ticket panel messages.
- Legacy close-request button interactions give a private message directing staff to `/request close`.

## Data safety
- Additive migration `023_ticket_close_request_command` adds request message/reason metadata and an index. Existing ticket records and stored transcripts are retained.
- Existing 5.3.5 registration hotfix remains included.

## Validation
- Project static quality gate and focused ticket lifecycle, command access, and migration tests were run. Live Discord command registration and button interaction require deployment verification.
