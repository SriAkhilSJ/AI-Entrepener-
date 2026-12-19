# Team Availability & Capability Assessment

Upstream inputs: `scope-document.md`, `intent-backlog.md`, `feasibility-assessment.md`.

## Evidence classification

- **Verified findings:** team size and roles from `team.md` (two people; one owner account; owner is the only approver of public items) and owner answers Q1–Q6 in `team-formation-questions.md`.
- **Estimates:** capacity percentages are qualitative judgements, not measured timesheets.
- **Assumptions:** AI agent capacity is effectively continuous; owner's availability for approvals stays at two batches a week during the 30-day window.
- **Recommendations:** topology, RACI, gap remediation and onboarding checklist are the agent's proposal for the owner to confirm.
- **Unknowns:** actual hours the owner can commit beyond approvals; real effort of the Meta/Instagram API spike.

## Team and capacity (owner Q1 A, Q2 A, Q4 A)

| Member | Role | Availability / capacity | Source |
|---|---|---|---|
| Owner | Product decision-maker; only approver of public items and anything public | Two batch approvals a week (~3 posts a week) plus quick decisions; no competing initiatives | `team.md`; `intent-statement.md` Q6; Q2/Q4 answers |
| OpenCode (AI coding agent) | Implementer: coding, integration, tests, artifacts | Continuous; no other commitments | Q1/Q2 answers |
| ChatGPT (AI-DLC Director) | Advisory / enabling reviewer and decision delegate for routine approvals | Async advisory during stage gates | Q5 B; Q6 A |

- No other developers, no external partners or contractors, no AWS Professional Services (Q6 A).
- No competing initiatives draw from this talent pool (Q4 A).

## Preferred topology (owner Q5 B)

**One stream-aligned team** (owner + OpenCode AI implementer) **plus an advisory/enabling role from ChatGPT as director** (review and routine decisions). No platform team, no complicated-subsystem team. Interaction mode: collaboration during gates, X-as-a-service for routine execution.

## Skills required vs available (owner Q3 B)

- Required: product judgement, Next.js 15 / React 19 / TypeScript / Drizzle / Postgres-PGlite coding, AI prompt and content generation, Instagram/Meta Graph API integration, Razorpay payments, QA and testing, delivery coordination.
- Available: owner product judgement and approvals; OpenCode for coding, integration and testing; ChatGPT for review and decision support.
- **Confirmed gap:** Instagram/Meta API experience is a genuine gap (Q3 answer B). Plan extra time and a **spike** to prove the Instagram Login publishing and limit/error handling before committing the walking skeleton. See `skill-matrix.md` for the full gap analysis and remediation plan.

## RACI matrix

| Phase / decision | Owner | OpenCode | ChatGPT (Director) |
|---|---|---|---|
| Ideation gates (scope, research, feasibility) | A (approver) | R (prepares artifacts) | C (reviews, chooses on owner's behalf, records decision) |
| Requirements & design | A | R | C |
| Build & test | I (sees results only) | R/A (implements and validates) | C (review gates) |
| Public item approval (posts, replies, listings, sales) | A | R (queues proposal with reasoning) | I |
| Spend within caps | A (sets caps) | R (enforces caps) | I |
| Phase handoff | A | R | C |

R = responsible, A = accountable, C = consulted, I = informed.

## Capacity allocation agreement (recommendation)

- OpenCode: continuous implementation across stages, batching work for the owner's review.
- Owner: two approval batches a week (~3 posts a week) plus gate decisions delegated to ChatGPT.
- ChatGPT Director: reviews every gate and answers clarifying questions; escalates only genuinely unresolved founder-level decisions.

## Skill gap remediation plan (recommendation)

1. **Instagram/Meta API spike** (time-boxed) before the walking skeleton: create a Meta app, confirm Instagram Login route on the owner's professional account, call `content_publishing_limit`, test a container/publish flow or a stub-equivalent, and record errors/limits.
2. Read the official Meta Content Publishing documentation and keep a short internal note of the exact permissions and limits.
3. Reuse the existing repo's test seams (stub model, Instagram, payment clients) per `team.md` Testing Posture.
4. Add a short onboarding note for the repo (scripts, test commands, environment variables) in the coding stage.

## Onboarding checklist (recommendation)

- [ ] Owner has a Meta app and Instagram professional account (or knows the setup steps).
- [ ] Owner has a model-provider API key and Razorpay account (or the setup list).
- [ ] OpenCode knows the repo commands (`npm run test`, `npm run typecheck`, `npm run lint`, `npm run build`) and the existing test suite.
- [ ] Shared understanding of the fences: nothing public without approval, ₹500 lifetime / ₹10 per day caps, no paid ads, no paid services, no fabricated numbers or revenue.
