# Ideation Decision Log — 261217-first-rupee

Upstream sources: `intent-statement.md`, `stakeholder-map.md`, `scope-document.md`, `intent-backlog.md`, `competitive-analysis.md`, `market-research/market-trends.md`, `build-vs-buy.md`, `feasibility-assessment.md`, `constraint-register.md`, `raid-log.md`, `team-assessment.md`, `skill-matrix.md`, `mob-composition.md`, `wireframes.md`, `user-flow.md`.

## Evidence classification

- **Verified decisions:** each row below records a choice confirmed by the owner (through the delegated Director) or a sourced platform/regulatory fact.
- **Estimates / assumptions / recommendations / unknowns:** captured in the linked stage artifacts.

## Decisions by stage

| # | Decision | Rationale / source | Date |
|---|---|---|---|
| D-01 | Workflow scope `feature`, depth Standard, one owner and one Instagram business | `intent-statement.md` [scope], Q8 | 2026-12-17 |
| D-02 | Milestone: one Instagram business loop earns the first real rupee; success = one stranger pays and receives the product within 30 days of first published post | `intent-statement.md` Q4, Q5, Q12, Q13 | 2026-12-17 |
| D-03 | Long-term product intent preserved: AI Entrepreneur as an AI-managed business franchise; 261217-first-rupee is the first-revenue validation milestone | `intent-statement.md` Q14 | 2026-12-18 |
| D-04 | Fences kept: nothing public without owner approval; ₹500 lifetime and ₹10/day model caps; no paid ads, no paid services, no fabricated numbers or revenue | `intent-statement.md` [desc], memory M1–M6 | 2026-12-17 |
| D-05 | Build the orchestration loop; use free or usage-based commodity services (Meta API, Razorpay per transaction, free hosting, model API within caps); avoid USD recurring SaaS | `build-vs-buy.md` Option A; `competitive-analysis.md` | 2026-12-18 |
| D-06 | Feasible with constraints; proceed with the Meta API spike before the walking skeleton; live accounts/keys are the blocking dependency | `feasibility-assessment.md`; `constraint-register.md`; `raid-log.md` R-01 | 2026-12-18 |
| D-07 | Version-one content: captions, images, carousels and simple/silent reels; reels with audio/motion deferred; offer is a low-priced PDF/template | `scope-document.md`; `scope-definition-questions.md` Q6 B | 2026-12-18 |
| D-08 | Sequencing: risk-first walking skeleton (PU-09) then the rest; 30-day verdict window is the only deadline | `scope-document.md`; `intent-backlog.md` | 2026-12-18 |
| D-09 | Team: one stream-aligned team (owner + OpenCode AI implementer) plus ChatGPT as advisory Director; owner approves in two weekly batches; Instagram/Meta API gap → time-boxed spike | `team-assessment.md`; `skill-matrix.md`; `mob-composition.md` | 2026-12-18 |
| D-10 | UX: owner web app (Queue landing, Dashboard, Research & Offer, Published & Metrics, Playbook, Settings) plus public product page; responsive, repo styles, WCAG 2.1 AA baseline; permissions cover internal actions only, public items always need owner approval | `wireframes.md`; `user-flow.md`; `rough-mockups-questions.md` | 2026-12-18 |
| D-11 | Ideation handoff: all stakeholders agree on intent/scope, risks acknowledged, budget committed, mockups reflect vision, research supports proceeding, mobs staffed | `approval-handoff-questions.md` Q1–Q6 (all A) | 2026-12-18 |

## Open decisions carried to Inception

- Exact Meta app-review steps and the live publishing limit (read `content_publishing_limit` at build time) — `raid-log.md` I-01, D-05.
- Model cost per post inside the ₹10/day and ₹500 lifetime caps — `raid-log.md` A-03.
- DPDP compliance design before 13 May 2027 — `constraint-register.md` RC-01/RC-02.
- Exact sign-in method and final copy for the mockups — `user-flow.md` unknowns.
- Offer price within the observed ₹99–₹149 band — `competitive-analysis.md`.

## Deferred / rejected options

- USD recurring SaaS tools (Predis.ai, Hootsuite, Buffer, Later) — rejected for recurring fee and generic fit (`build-vs-buy.md` Option C).
- Thin partner/integrate only — rejected as it lacks the AI-managed loop (`build-vs-buy.md` Option B).
- Multi-user/multi-project, paid ads, DM automation, other platforms, app-store build, audio/motion reels in version one — out of scope (`scope-document.md`; `intent-statement.md` Q8).
