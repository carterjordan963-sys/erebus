# EREBUS 5.3.6 installation

This release adds a command-based, customer-approved ticket closure workflow. It is built on the 5.3.5 registration-hotfix loader and retains the nickname batch feature and existing data.

## Deploy on Hosters

1. Download and upload `EREBUS-5.3.6-TICKET-CLOSE-REQUEST.zip` using **Full Deploy**.
2. Keep the existing environment variables and persistent data volumes. Do not delete or reset `/data`, `/app/data`, `/app/database`, or `/app/db`.
3. Let Hosters install dependencies from `package-lock.json` and start `node index.js`.
4. Confirm the startup log shows migration `023_ticket_close_request_command` applied, the command loader includes `request`, and slash-command registration completes without a Discord `Invalid Form Body` error.
5. In an active ticket, a staff member runs `/request close` (optionally include a reason). The opener receives the request message and can accept closure or decline.

No new environment variables are required for this feature. Existing Discord application credentials and bot permissions should remain as configured. The bot needs the same ticket-management permissions already required for the normal transcript-first close workflow, including Manage Channels and access to the configured transcript archive.

## Behavior

- `/request close` is run inside an open ticket by an authorized staff member.
- It posts a separate request message in the ticket; it is not part of the permanent ticket panel.
- The ticket opener can **Accept & close ticket** or **Keep ticket open**.
- No moderator or staff role is pinged. Only the ticket opener is mentioned on the pending request.
- Accepting uses the existing transcript-first close/archive path. If the transcript archive or channel close fails, the ticket is not silently deleted.
- Declining clears the pending request and leaves the ticket open. A new message from the staff member who requested closure withdraws the pending request.
- Pending requests are exempt from inactivity auto-close until the opener decides.

This package is a source-validated release; live Discord registration and the interactive button flow must be verified after deployment in your server.
