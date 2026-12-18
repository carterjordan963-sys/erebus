# EREBUS 5.4.0

## Ticket closure

- `/ticket close-request` saves a request by the opener and posts its status for staff. A queue can permit invited participants to request closure.
- `/ticket close-cancel` withdraws a pending request by the person who made it. `/ticket close-approve` and `/ticket close-deny` are available to authorized queue staff. Denial records a reason and keeps the ticket open.
- Existing `/request close` lets staff ask the opener to confirm closure. Existing request-message buttons are validated against the stored ticket and message. A subsequent human reply from the requesting staff member withdraws the staff proposal.
- `/ticket close` asks for a reason before the staff override. `/ticket reopen` opens a private follow-up linked to the closed ticket. `/ticket manage`, `/ticket assign`, and `/ticket transfer` provide staff actions for the current ticket.
- The close operation saves the transcript, confirms the private upload, and then removes the ticket channel. A pending request can be resolved only once. Transcript or upload errors leave the ticket open. Repeat a closure request to retry a failed notification.
- The default inactivity warning is at 23 hours, with closure due at 24 hours after the last qualifying activity. Replies from the opener, an invited participant, or authorized staff reset the timer. Pending closure requests and paused tickets stay open. Failed automatic closes retry with a persisted delay.

## Corrected Staff Access Model

Support Staff, Moderator, and Staff Manager share the channel baseline below. Assigning a staff role is enough after the corresponding role overwrites have been applied. Ticket participants keep their individual access through the ticket workflow.

| Area | View | Post or participate |
| --- | --- | --- |
| Actual guild owner | All | All |
| Main and Assistance categories and ordinary channels | Yes | Read only by default |
| General, Party Up, and Staff Chat | Yes | Yes |
| Ordinary community voice rooms and text chat | Yes | Text chat is writable. Existing Connect and Speak policy applies |
| Active ticket channels | Yes | Yes |
| Ticket queue categories | Yes | Read only |
| Private transcript archive | Separately configured | Read only for archive reader roles |
| Logs, security, integrations, payment administration, and unrelated private channels | Separately configured | Separately configured |

The owner’s `/setup access` report includes current effective permissions, role and channel IDs, stacked and member-specific overwrites, proposed changes, known legacy provenance, and any remaining manual blocks. The approved action checks the current state against the preview and reports effective permissions afterward. Discord Administrator grants are flagged separately because they bypass channel overwrites.

## Command capabilities

| Role or condition | Ticket and related capabilities |
| --- | --- |
| Opener | Request or cancel their own closure, and answer a staff proposal |
| Invited participant | Answer a staff proposal. Request closure when enabled for the queue |
| Support Staff | Work in tickets and use support tools. Default closure scope is support and commerce queues |
| Moderator | Moderation tools and ticket handling. Default closure scope is report and appeal queues |
| Staff Manager | Staff operations and default closure access across configured queues |
| Inner Circle | Existing explicit ticket access, with no default closure approval capability |
| Archive reader or configured EREBUS administrator role | Separate archive command access |
| Actual guild owner | All ticket queues and the live setup approval actions |

## Shared interface and data

The 11 managed panels use the updated shared card rendering and are versioned for in-place reconciliation. The build gate renders them offline and validates their registered controls. Shared embed formatting observes the Discord size budget. Router feedback handles stale controls and avoids returning internal error details to members. Archive and setup reports use Discord-supported attachments. [Discord message reference](https://docs.discord.com/developers/resources/message), [Discord Components V2 reference](https://docs.discord.com/developers/components/reference).

Migration 024 adds request history, archive references, inactivity state, and links from follow-up tickets. Existing tickets and transcripts are retained. See [installation and rollback](INSTALL-5.4.0.md) and the [engineering audit](AUDIT-5.4.0.md).
