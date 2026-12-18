# EREBUS 6.0.4 — Ticket closure and inactivity repair

- `/ticket close-request` is staff-only and sends a closure decision to the ticket opener. The opener chooses **Yes, close ticket** or **No, keep open**; there is no second staff approval step.
- Closure request messages do not ping the opener or staff roles. Mentions are disabled on the message payload.
- Inactivity defaults are now 24 hours without qualifying activity, followed by a 12-hour response window. The reminder includes an **I'm still here** button; the opener or an invited participant can restart the timer with one click. Sending a qualifying message also resets the timer.
- The inactivity window migration changes only the prior 6.0.3 built-in 23h + 1h defaults. Other configured durations are retained.
- `/setup archive-access` can now authorize either a role or a specific existing member. This only changes EREBUS's allowlist for transcript commands; it never changes Discord channel permissions. This is for member-specific archive overrides that are already intentionally present. Allowlisting a member grants access to every transcript in that archive, not only their own ticket, so only authorize members who should be able to read the complete archive.

## Upgrade

Back up the database before upgrading. The migration is additive and does not delete ticket records, transcripts, roles, channels, or overwrites. Deploy slash commands after upgrading so the updated `/ticket close-request` staff permission is published.
