# EREBUS rework — research notes

Research was used to select practical interaction patterns rather than copy another bot's branding or code.

## References and decisions

- **Discord Components Reference** — https://docs.discord.com/developers/components/reference
  - Use current native components for persistent panels and quick-submit cards.
  - Keep text display content within Discord's documented 4,000-character limit and keep container children within component limits.
  - EREBUS keeps Components V2 composition behind one shared renderer so every panel receives the same validation and theme.

- **Ticket Tool overview and workflow reference** — https://discord-media.com/en/news/what-is-ticket-tool-a-guide-to-discords-1-support-bot.html
  - Useful support-bot patterns include visible ticket panels, ticket forms that collect context before channel creation, and transcript saving at closure.
  - EREBUS retains the requested single public ticket selector, category-specific private queues, intake forms and transcript-first closing.

- **Better Tickets panel guidance** — https://bettertickets.gg/guides/discord-ticket-panel-ideas
  - Action-first labels, read-only panel channels, restrained descriptions and testing as a regular member are strong usability practices.
  - EREBUS uses concise button language and keeps the public ticket selector in the existing support channel.

- **BuiltByBit Vouch Bot reference** — https://builtbybit.com/resources/vouch-bot-simple-discord-bot.106584/
  - Branded review cards, consistent records and stored review history are useful reputation-system patterns.
  - EREBUS preserves its 1–5 star flow, private review approval and public review history.

- **Suggestions Bot** — https://suggestions.gg/
  - Low-friction suggestion capture and a clear feedback destination are useful community patterns.
  - EREBUS keeps suggestion submission button-first, with a new follow-up card after each post.

- **Discord AutoMod overview** — https://discord.com/safety/auto-moderation-in-discord
  - Use Discord's native safety controls alongside bot-side filters and human moderation; keep exemptions and permissions explicit.
  - EREBUS's staff dashboard now makes recent AutoMod incident volume more visible without changing the configured policy.

- **Production logging and monitoring guide** — https://kerit.cloud/blog/logging-and-monitoring-a-discord-bot-in-production/
  - Context-rich errors, distinct log levels and simple operational metrics help diagnose failures.
  - EREBUS already has structured event/audit services; the reworked staff overview surfaces high-value queue and incident information.

## Explicit design constraints

- Do not prefix panel sections or form prompts with `01`, `02`, etc.
- Keep EREBUS's black, graphite, moonlight-silver and bone-white identity; use the existing monochrome cosmic banner assets.
- Keep banners full-width and omit image descriptions that create unwanted ALT affordances.
- Preserve one public ticket entry panel and seven staff-only category queues. A ticket type selected by a member determines the private parent category.
- Setup must remain preview/apply, idempotent and non-destructive to ordinary server resources.
- Do not introduce new public channels or panels inside the private ticket categories.


## Seller operations research addendum — 2026-11-27

The seller suite in 5.1.0 follows these current product and platform principles:

- **Ticket routing and buyer support:** Ticket Tool documents intake panels, permissions, transcripts and role-based handling as core support workflows. EREBUS uses the same workflow pattern while preserving the server's existing one-panel/seven-private-queues layout. Source: https://tickettool.xyz/ and https://docs.tickettool.xyz/ (accessed 2026-11-27).
- **Interaction-first storefront:** Discord's Components and interaction references document buttons, selects and modal flows as first-class UI primitives. EREBUS uses a public product selector, a product detail view and a modal for quantity/coupon/order notes, rather than forcing buyers to learn slash commands. Sources: https://docs.discord.com/developers/components/reference and https://docs.discord.com/developers/interactions/receiving-and-responding (accessed 2026-11-27).
- **Payments and compliance:** Discord has separate Monetization Policy and Monetization Terms for Discord-native monetization. EREBUS 5.1.0 does not process payments or represent that an external payment is verified; it stores an HTTPS checkout link/instructions and requires staff to verify payment in the payment provider's own dashboard. Sellers remain responsible for their product eligibility, local law, tax, refund and consumer-protection duties. Sources: https://discord.com/developers/docs/policies-and-agreements/monetization-policy and https://discord.com/developers/docs/policies-and-agreements/monetization-terms (accessed 2026-11-27).
- **Moderation and community safety:** Discord documents AutoMod for reducing repetitive spam and harmful content before it reaches public channels. EREBUS retains its own server-side moderation and audit workflow; AutoMod should be configured alongside it where appropriate, not assumed to be a replacement for staff review. Sources: https://discord.com/safety/auto-moderation-in-discord and https://support.discord.com/hc/en-us/articles/4421269296535-AutoMod-FAQ (accessed 2026-11-27).

These sources inform UX and risk controls; they are not endorsements of EREBUS or legal advice.
