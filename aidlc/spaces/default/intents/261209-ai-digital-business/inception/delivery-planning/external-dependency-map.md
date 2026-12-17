# External Dependency Map — AI Entrepreneur

A **Bolt** is one build pass over a Unit of Work, ending in something that runs and is verified. This file lists what sits outside the team and could hold a Bolt up, with the owner, the lead time, the Bolt it blocks and what happens if it slips.

| # | Dependency | Owner | Lead time | Blocks | If it slips |
|---|---|---|---|---|---|
| 1 | **Gemini API credit** (Google AI Pro, $10/month credit; `gemini-omni-1.2-flash` for video) | Owner | Same day | Bolt 2 (provider path), Bolt 4 (video/reel) | Run on the local renderer and the stub provider; the skeleton and approval flow do not need a live model. Video ships with a static reel fallback. |
| 2 | **Meta app + Instagram tokens** (app secret, long-lived token, webhook subscription) | Owner | App review can take days to weeks | Bolt 5 | Connection state, publish and reconciliation are built and tested against the stub (`INSTAGRAM_LIVE=0`). Bolts 1–4 and 6–9 are unaffected. |
| 3 | **Razorpay keys** (own-product checkout and refunds) | Owner | Same day, once KYC is complete | Bolt 6 | Affiliate and content-deal paths still work (they need no key). The own-product checkout stays behind the stub and is marked unvalidated until the keys land. |
| 4 | **SearXNG instance** (primary search) | Builder | 1–2 hours self-hosted | Bolt 3 | DuckDuckGo Instant Answers is the supplementary source; research continues at lower breadth. |
| 5 | **Free hosting** (Vercel preferred, Render free tier acceptable) | Builder | Same day | Bolt 9 | Local run only; launch waits. No paid host is added in version one. |
| 6 | **Supabase Free limits** (no automatic daily backups; storage and row caps) | Builder | — | Bolt 9 | Own backup job and restore drill (C15) covers the missing daily backup; caps are monitored and documented. |

## Standing conditions

- **Secrets pasted in chat must be rotated** before Bolt 5 and Bolt 6 go live: the Meta app secret, both Instagram tokens and the Velona provider key. Rotation is a launch-checklist item, not a Bolt.
- **Canva Pro is conditional.** It is a preferred renderer, never the guaranteed path; the local renderer must pass Bolt 4 without it.
- **No paid service, no recurring fee.** Every dependency above is on a free tier or already paid for by the owner.
- **No live external call in a test.** `MODEL_LIVE`, `INSTAGRAM_LIVE` and the payment stub default to off; a Bolt that needs a live call to pass is not done.

## What the plan assumes

The skeleton (Bolt 1) and the money gate (Bolt 2) need **no external account at all** — both are testable with the stub seam. That is deliberate: the riskiest contracts are proven before any dependency can block the work.
