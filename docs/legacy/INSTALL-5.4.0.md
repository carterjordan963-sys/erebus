# Install EREBUS 5.4.0 on Pterodactyl

Use the existing Pterodactyl server and its persistent data volume. Node 24 was used for release validation. The project declares Node 22.5 or newer.

## Upgrade from 5.3.6

1. From the existing release, stop EREBUS and record the active database path. Keep the existing environment variables and the original release archive.
2. Back up the application files and run `npm run backup` from the existing project to take a consistent SQLite snapshot. Copy the resulting backup somewhere outside the deployment destination.
3. Upload and extract the release ZIP into `/home/container`. The extracted `index.js` and `package.json` belong directly at that path. Preserve the existing `.env`, database, host environment, and persistent volume. Keep `DATABASE_PATH` pointed at the existing database when it is configured.
4. Run `npm ci`, then `npm run build`. The build validates syntax, command registration payloads, component routes, panel renders, and the database schema offline.
5. Run `npm run migrate`. The upgrade from 5.3.6 applies `024_ticket_closure_workflow`. Repeating the command should report that the database is already up to date.
6. Start the server using `node index.js`. Confirm that startup identifies build 5.4.0. `npm run health` checks configuration and database health using the configured runtime environment.
7. In a test guild or test channels, run `/setup status` and `/ticket status`. Run `/setup access` for a test member and review the attached report before approving changes. Run `/setup all` as the server owner when a full setup plan is needed.

The archive contains program source, documented configuration, and artwork. Populate credentials through the host environment or the retained local `.env`. The release introduces no required environment variables.

## Bindings and archive access

- Use `/setup access-map` to select the existing Main and Assistance categories and the General, Party Up, and Staff Chat channels by ID. The diagnostics identify missing or ambiguous matches.
- Use `/setup ticket-route` for existing private queue categories with custom names. Queue categories can be provisioned through the owner-reviewed `/setup all` plan.
- Use `/setup archive-access` when a role needs separate transcript command access. Review the corresponding channel overwrites through `/setup all`. The guild owner and configured EREBUS administrator roles have archive command access.
- The bot needs channel-management permissions in each ticket and the ability to view, post embeds, and upload files in the private transcript archive. Staff permission repairs also need Manage Roles for the relevant channels and role positions.
- Use `/setup ticket-policy` to set the queue’s explicit reviewer roles or allow invited participants to request closure. The explicit reviewer list overrides the standard queue roles. The owner can restore the standard policy with the defaults option.
- Use `/ticket inactivity` to view or set inactivity windows, configure a queue override, or pause or resume automatic closure inside an individual ticket.

## Rollback

1. Stop 5.4.0 and back up its current database and application files. This preserves activity recorded after the upgrade for later recovery.
2. Restore the prior application package and the pre-upgrade database snapshot together. Keep the existing host environment. Restore against a stopped bot and remove stale SQLite WAL and shared-memory sidecar files from the target restore location after saving the current state.
3. Run `npm ci` in the restored release, then start `node index.js`. Verify the build label, database path, and ticket counts.
4. Review any permissions or panel placements applied on Discord after the upgrade. Those live changes have their own setup audit and are independent of the source and database restore.

Restoring the earlier snapshot rolls back database changes after that snapshot. Keep the newer backup if those records may be needed.
