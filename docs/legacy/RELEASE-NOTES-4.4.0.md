# EREBUS 4.4.0 — guided server setup

## New

- Added `/setup all` to scan the current guild and produce an ephemeral, administrator-only setup preview with an explicit Apply/Cancel step.
- Added `/setup status` for a read-only configuration overview.
- Setup reuses recognized channels, the existing ticket category, and existing roles. Missing destinations are reported; setup does not create or delete roles, channels, or categories, and does not rename/move channels.
- Adds channel-level access rules for recognized public text channels, staff-only channels, payment-management areas, and common community voice rooms. Customer/client categories are intentionally left unchanged to avoid exposing one customer's private channel to other customers.
- Detects the existing automatic Member role, trusted staff/admin/payment role groups, log destination, and ticket category; existing settings are preserved where already configured.
- Applies a restrained monochrome role-name/color palette only to recognized role names. It does not modify role permission bits or role hierarchy positions.
- Initializes AutoMod/security/welcome defaults only where configuration is absent; existing AutoMod tuning and opt-outs are preserved.
- Syncs managed panels by editing the registered panel message instead of posting a duplicate each time.
- Adds a compact `/setup` help/status surface and updates the private Control Center to direct administrators to the guided workflow.

## Safety and validation

- Preview is bound to the initiating administrator and guild, expires after 10 minutes, and can be applied only once.
- The Apply step revalidates the guild, actor, role/channel existence, bot permissions and role hierarchy.
- Permission changes are channel overwrites for detected channel classes; existing arbitrary per-channel permission matrices are not fully generalized. Review the preview and warnings before applying.
- Source-level project check and JavaScript syntax/import checks pass. Live Discord behavior, panel sync, real permission effects and role edits require testing in a private test guild before production.
