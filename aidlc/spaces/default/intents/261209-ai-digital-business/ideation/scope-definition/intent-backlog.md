# Intent Backlog — AI Entrepreneur

Prioritised proto-Units. Priority is MoSCoW; order is dependency-first. Every item traces to the confirmed scope document and the PRD.

## P0 — Foundation and isolation (must)

| ID | Capability | PRD § | Depends on | Done when |
|---|---|---|---|---|
| B1 | Project entity and `project_id` on every record | §2, §15 | — | A second project can be created; no query returns another project's rows |
| B2 | Main dashboard: projects, active/paused, combined revenue/expenses/profit | §2.1 | B1 | The owner sees all projects and a true total |
| B3 | Project creation Mode A (niche → research → challenge) **and the business-model choice** (Affiliate / Digital product / Content creation / Both) | §2.2 | B1 | A new project is created with a researched niche and the owner's chosen model, or a rejected niche with reasons |
| B3a | Model change later: switch Affiliate / Digital / Content / Both without rewriting history | §2.2 | B3 | The new model applies from the next run; past records stay unchanged |
| B4 | Project creation Mode B (connect an existing account → analyse real data) | §2.2 | B1 | The analysis distinguishes measured data from assumptions |
| B5 | Project lifecycle: Start / Pause / Resume + eight states | §3 | B1 | State is visible and pausing never deletes data |
| B6 | Own-login install flow (no seeded account) | §19.1 | B1 | A production deploy can create the owner's login |

## P1 — Business Brain and runtime (must)

| ID | Capability | PRD § | Depends on | Done when |
|---|---|---|---|---|
| B7 | Project context, objectives, memory, strategy, campaigns | §4 | B1 | The Brain answers "where is this business?" without being told again |
| B8 | Decision record: objective → hypothesis → evidence → expected → actual → result → evaluation → next | §11 | B7 | Every important decision stores all eight fields |
| B9 | Event-driven agent runtime: queues, schedules, webhooks, prioritisation | §5 | B7 | Events select an agent; not all agents run for every event |
| B10 | Brain chat: natural conversation over the project's real data | §13 | B7 | "Our campaign isn't selling" produces an evidence-backed plan |

## P2 — Market and strategy (must)

| ID | Capability | PRD § | Depends on | Done when |
|---|---|---|---|---|
| B11 | Market Researcher: demand, customer problems, competitors, trends, gaps | §6.1 | B9 | Output has sources; no unsourced claim |
| B12 | Business Strategist: model, positioning, pricing, margins, roadmap | §6.2 | B11 | At least two alternatives with trade-offs |
| B13 | Affiliate Intelligence: discover programs, compare commissions, rank | §6.3 | B11 | No fabricated program, availability or rate |
| B14 | Search layer: DuckDuckGo default, SearXNG optional, fetch-and-cite | §15 | — | A claim without a fetched source is refused |
| B15 | 12-stage workflow with persistent stage | §7 | B9 | A project never restarts completed research |

## P3 — Content studio (must)

| ID | Capability | PRD § | Depends on | Done when |
|---|---|---|---|---|
| B16 | Content Strategist: pillars, calendar, campaigns | §6.4, §10 | B12 | Calendar ties every post to an objective |
| B17 | Creative Director: reel concepts, hooks, story, carousels | §6.5 | B16 | Briefs are specific enough to produce |
| B18 | Content Producer: captions, images, carousels, reels | §6.6, §10 | B17 | Real rendered media, not a script pretending to be media |
| B19 | Canva integration: brand templates, autofill, MP4/PNG export | §10 | B18 | A template reel exports and is stored |
| B20 | Gemini Omni Flash video path | §10 | B18 | A generated clip is stored with its cost recorded |
| B21 | Content evaluation: hook, relevance, brand, quality, CTA | §10 | B18 | A weak item is rejected before the owner sees it |

## P4 — Instagram (must)

| ID | Capability | PRD § | Depends on | Done when |
|---|---|---|---|---|
| B22 | OAuth and per-project professional account connection | §8 | B1 | The owner creates/authorises one professional account per project; two projects hold two separate tokens; a project without one stays **not connected** and cannot publish |
| B23 | Publishing (posts, reels, carousels), status, retries | §8 | B22 | An approved item publishes; a failure is visible and retry-safe |
| B24 | Insights and comments | §8 | B22 | Reach, saves, clicks and comments are stored per post |
| B25 | Webhooks and DM automation — **gated** behind a written Meta-policy check, app review for messaging permissions, B26's runbook and the per-project spend cap | §8, §9 | B22, B26 | A permitted message triggers an approved flow; the 24-hour window is respected; the gate is documented before switch-on |
| B26 | Ban-recovery runbook | §16 | B25 | Stop, read, appeal once, tell the owner — written before switch-on |

## P5 — Monetization and finance (must)

| ID | Capability | PRD § | Depends on | Done when |
|---|---|---|---|---|
| B27 | Affiliate link at draft time, disclosure line, click-out tracking — **only when the project model includes Affiliate** | §9 | B13, B18, B3 | The approved caption contains the real link and the disclosure |
| B28 | Own-product manufacture, checkout, delivery, refunds — **only when the project model includes Digital product** | §9 | B18, B3 | A paid customer receives the file; a refund reverses the sale |
| B28a | Content-led revenue: a sponsor/brand deal record with deliverables, owner approval and an owner-confirmed payment; no automated invoicing in v1 — **only when the project model includes Content creation** | §9 | B18, B3 | A brand deal is recorded with its deliverables, approval and confirmed payment; it is never counted as revenue before confirmation |
| B29 | DM Sales Agent: qualify, answer, recommend, share approved links | §6.8, §9 | B25 | Conversations feel natural and every link was approved |
| B30 | Financial Analyst: clicks, leads, confirmed conversions, commissions, expenses, ROI | §6.9, §12 | B27, B28 | Estimated and confirmed are separate; unprofitable campaigns are named |
| B31 | Price field on the approval card | §13 | B28 | The owner approves a price, not just a product |

## P6 — Learning and quality (must)

| ID | Capability | PRD § | Depends on | Done when |
|---|---|---|---|---|
| B32 | Learning Agent: campaign history, success/failure patterns, experiments | §6.10, §11 | B8 | A recommendation cites the numbers behind it |
| B33 | Pivot rule: change one thing (offer, format or angle — **not the niche**), record why, keep going; a niche change is proposed and needs owner approval; ask after three | §3 | B32 | The only hard stop is the budget, not a pause screen; the niche never changes silently |
| B34 | Autonomy modes: Advisory / Assisted / Autonomous with per-kind permissions | §14 | B5 | The owner can widen or narrow what is pre-approved |
| B35 | Security: isolation tests, prompt-injection defence, secret handling, emergency stop | §16 | B1 | No cross-project read is possible; no secret appears in a log |
| B36 | Production qualification: integration, security, isolation, failure recovery, performance, deploy | §17.10 | all | The 24-item acceptance test is demonstrated with real integrations |
| B37 | Budget caps enforced in code: ₹500 lifetime and ₹10/day per project, checked before every model call | §14, Q5 | B7 | A call that would exceed either cap is refused; the cap is the only hard stop |

## Explicitly deferred (not v1)

- Other social platforms.
- Paid ads.
- Serving other users (M3).
- App-store builds.
- Enterprise workspace features.

## Traceability

Every backlog item maps to a PRD section and to a success metric in `scope-document.md` §4. Items without a source are not added (§18 rule 4).
