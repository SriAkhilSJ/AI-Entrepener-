# Intent Backlog — 261217-first-rupee

Upstream inputs: `intent-statement.md`, `feasibility-assessment.md`, `constraint-register.md`, `scope-document.md`.

## Evidence classification

- **Verified findings:** scope boundaries, fences and constraints trace to `intent-statement.md` and `constraint-register.md`.
- **Estimates:** priority ranking below is qualitative (MoSCoW from the owner's Q2 answer plus risk-first ordering from Q4 answer A); no effort estimates in hours.
- **Assumptions:** each proto-unit can be delivered inside the existing Next.js/TypeScript/Drizzle repo with stub seams and later live adapters.
- **Recommendations:** proto-unit breakdown and their acceptance checks are the agent's proposal for Units Generation.
- **Unknowns:** exact story breakdown and effort will be refined in later stages.

## Prioritization method

MoSCoW categories from the owner's Q2 answer (`scope-definition-questions.md`):
- **Must-have (Q2 A–D):** research with real sources; offer/price; content creation + self-evaluation; approval queue; publishing; measurement; one evidence-based change; playbook; Razorpay payment + delivery.
- **Nice-to-have for later (Q2 E):** reels with audio/motion, multiple offers, deeper analytics.
- **Locked out for version one (owner Q6 B):** reels with audio in version one (plus the product boundaries).

Sequencing: **risk-first walking skeleton (owner Q4 answer A)** — prove connect → draft → approve → publish → record with the smallest live slice, then add the rest.

## Proto-Units (intent backlog)

| ID | Proto-Unit | What it delivers | Priority | Depends on | Acceptance check (sketch) |
|---|---|---|---|---|---|
| PU-01 | Accounts, keys & connections | Owner provides Instagram professional account + Meta app (Instagram Login), model-provider API key, Razorpay account; app connects them with health checks and stub seams for tests | Must (blocker for live) | — | Connection status visible; stubbed clients in tests; live publish/charge proves the wiring |
| PU-02 | Approval queue & permissions | Every public item is a visible proposal with reasoning; permission modes (No Permission / Ask Every Time / Allow Once / Allow Automatically) are checked before consequential actions; owner approves or rejects each item | Must | PU-01 | Nothing publishes, replies, lists or sells without an approved item; denied action leaves a visible reason |
| PU-03 | Research & offer | Research demand, competitors and gaps with real cited sources; choose an offer and price for a PDF guide/template in the Hindi/Hinglish niche | Must | — | Offer + price + source list recorded in the playbook; no fabricated numbers |
| PU-04 | Content creation & self-evaluation | Captions, images, carousels and simple reels (no audio/motion in v1) with self-evaluation before queuing | Must | PU-03 | Draft content passes self-evaluation checklist; owner sees it in the queue |
| PU-05 | Publishing & measurement | Publish approved item via Instagram Graph API (Instagram Login, professional account); measure reach, saves, clicks and sales | Must | PU-02, PU-03, PU-04 | One approved post goes live; metrics captured with timestamps; failures surfaced clearly |
| PU-06 | Payment & delivery | Razorpay payment link/checkout (2% + GST per successful transaction); deliver the PDF/template; record payment record, delivery confirmation, and owner's stranger/loop confirmation | Must | PU-03, PU-05 | A stranger's payment produces the three-part evidence in the playbook |
| PU-07 | Evidence-based change & playbook | Propose one evidence-based change from measured results; record decisions with evidence; keep the playbook of what was learned; pivot on failure instead of stopping | Must | PU-05, PU-06 | Playbook shows decision, evidence, and the single proposed change; pivot path exists |
| PU-08 | Cost guardrails | Enforce ₹10/day model cap and ₹500 lifetime cap; meter calls; stop gracefully; no paid services or recurring fees | Must | PU-01 | Calls stop at cap and report the cap reached; spend record exists |
| PU-09 | Walking skeleton slice | Smallest live path: connect → draft → approve → publish one post → record (risk-first) | Must | PU-01, PU-02, PU-03, PU-04, PU-05 | One real approved post is published and recorded end-to-end |
| PU-10 | Later: reels with audio/motion, multiple offers, deeper analytics | Nice-to-have enhancements after the first rupee | Nice-to-have (later) | PU-04, PU-07 | Deferred until version one has earned money |

## Dependency order (recommended)

1. PU-01 (accounts, keys & connections) — and PU-08 (cost guardrails) as cross-cutting.
2. PU-03 (research & offer) and PU-04 (content creation & self-evaluation).
3. PU-02 (approval queue & permissions) — mandatory before any public action.
4. PU-09 (walking skeleton slice) — proves the riskiest path live.
5. PU-05 (publishing & measurement) and PU-06 (payment & delivery).
6. PU-07 (evidence-based change & playbook) to complete the loop.
7. PU-10 later, after the first rupee.

## Mapping to the value stream

`scope-document.md` § Value stream maps PU-01/PU-03/PU-04 to Understand/Decide/Create, PU-02 to Approve, PU-05 to Publish/Measure, PU-06 to the first rupee, and PU-07 to Improve. Every must-have proto-unit traces to the owner's confirmed must-have answers or the `intent-statement.md` fences; no proto-unit introduces a capability not sourced above.
