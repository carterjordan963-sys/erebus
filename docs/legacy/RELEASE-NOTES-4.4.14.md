# EREBUS 4.4.14 — Submission follow-up boxes

- After each successfully published clip, EREBUS posts a compact “Submit another clip” box directly below it.
- After each suggestion, EREBUS posts a compact “Submit a suggestion” box directly below it.
- After each publicly published vouch (immediate publication or staff approval), EREBUS posts a compact “Leave a vouch” box directly below it. Pending reviews remain in the private staff queue and do not expose a public submission prompt until published.
- Each box uses the existing interaction handler and existing workflow; there is no second submission implementation.
- Failure to post a convenience box is logged but never rolls back or marks the preceding submission as failed.
- Existing top-of-channel panels remain available.
