# Risk and Sequencing Rationale — 261217-first-rupee

## Sources

- [units] `inception/units-generation/unit-of-work.md`, `unit-of-work-dependency.md`
- [components] `inception/domain-design/components.md`, `decisions.md`
- [questions] `inception/delivery-planning/delivery-planning-questions.md` (Q1–Q6)
- [bolt-plan] `inception/delivery-planning/bolt-plan.md`

## Heuristic used

Walking-skeleton-first (Cockburn), then risk-first for security/money boundaries, then value/depth. WSJF (Reinertsen/SAFe) scores are recorded per Bolt for transparency, but the actual delivery order is a human value judgment; technical dependencies from the Unit DAG constrain which orderings are legal. No recommended economic build order is claimed from the DAG itself.

## Why walking skeleton first

Team practices affirm a thin end-to-end slice first (connect, draft, approve, publish one post, record). B1 `u1-loop-skeleton` is the first dependency-resolved Unit (`depends_on: []`) and the walking-skeleton integrated slice. It exercises the core first-rupee loop wiring with stubbed external seams, establishing integration contracts and shared fixtures before later Units deepen each capability. A first design-stage review does not demonstrate a working skeleton; the skeleton checkpoint requires the intent's recorded, human-authorized Construction Verification Command to demonstrate the project's real end-to-end result, then human skeleton checkpoint approval. B1 is the thin integration skeleton, not a claim that the production-grade loop is complete; external services remain stubbed in tests.

## Why risk-first after the skeleton

The top worry (Q6 A) is payment/evidence correctness, cap/pause fail-closed, permission enforcement, middleware security gap and offer publish/checkout gate. B2 tackles security/permission/console gates immediately after the skeleton so fail-closed money behaviour and owner-only approval boundaries are proven before breadth. B3 validates offer-publication and checkout-activation gates before enabling live operations. B4 proves real Commerce payment/refund/chargeback/delivery/attribution/first-rupee evidence behaviour through tests (through stubbed provider seams, no live calls), not just stubbed contract tests; B1 contract tests establish expected behaviour and integration contracts only.

## WSJF scores vs actual delivery order

Formula: Score = (0.4 × Value + 0.4 × Time Criticality + 0.2 × Risk Reduction) / Size (each factor 1–5).

| Bolt | Score | Actual position | Why the position differs (if it does) |
|---|---|---|---|
| B1 `B1-loop-skeleton` | 1.67 | 1 | Walking-skeleton override: proves the loop hangs together before risk/value deepening; B4 has a higher score but depends on B2/B3. |
| B2 `B2-foundation-security-console` | 1.40 | 2 | Risk-first override: lower score than B4/B5, but security/money boundaries must be proven before capability depth. |
| B3 `B3-research-content-offer-approval` | 1.23 | 3 | Dependency: B4/B5/B6/B7 depend on B3's offer/content contracts. |
| B4 `B4-publish-insights` | 2.10 | 4 | Highest calculated score, but blocked by B2/B3 dependencies; it then delivers the Instagram publish/insights capability. |
| B5 `B5-learning-playbook-suggestion-verdict` | 0.87 | 5 | Depends on B4; lowest score, deepest loop value. |
| B6 `B6-commerce-evidence-buyer-pages` | 1.47 | 6 | Depends on B5 (U6 depends on U7); delivers the highest-value money/evidence path. |
| B7 `B7-daily-run-scheduler` | 1.55 | 7 | Depends on B5/B6; scheduling and daily coordination last. |

B4's higher WSJF score does not override B3 because B4 depends on B2/B3. B2's lower score does not override B1 because B1 is the walking skeleton. B5 follows B4; B6 follows B5; B7 follows B6/U8's prerequisites. The actual sequence is a deliberate economic override documented here; the DAG remains topology only.

## Dependency and topology constraints

- U1 `u1-loop-skeleton` is a root with no dependencies and no dependents; it can run first as the walking-skeleton integrated slice.
- U2 `u2-foundation-security-console` is the only other root and is a prerequisite on all paths to U3–U9.
- Among U3–U9 the technical contract edges form one reachability chain (U3→U4→U5→U6→U7→U8→U9, with additional shortcut edges); there are no other unit pairs without a dependency path.
- U9 `u9-scheduler-operations` depends on U2 and U8 only; its scheduler ingress route `/api/daily-cycle/tick` is exempt from the middleware Origin check via U2's PUBLIC_API exemption.
- No dependency edges were added to U1; U1 remains technically independent with `depends_on: []`.
- No artificial edges were added; the DAG is acyclic.

## External dependency gates

| Gated item | Owner | Duration (estimate) | Blocks which Bolt(s) | Fallback if it slips |
|---|---|---|---|---|
| Create Instagram professional (Creator/Business) account | Owner | days | B4 (U5 connection) | Setup gate stays incomplete; Queue hides proposals; no live publish |
| Create Meta app with Instagram Login + content publishing permission | Owner | days | B4 (U5 publish) | Setup gate stays incomplete; publish blocked |
| Obtain model-provider API key | Owner | days | B2/B3 (research/drafting) | Setup gate stays incomplete; drafting blocked |
| Create Razorpay merchant account + keys | Owner | days | B5 (checkout/payment) | Setup gate stays incomplete; checkout/payment blocked |
| Accept the proposed offer on Research & Offer | Owner | minutes | B3 (content drafting) | Content proposals not queued until offer accepted |
| Save permission mode and caps in Settings | Owner | minutes | B2 (internal actions), B3 (drafting) | No permission mode selected → AI does nothing until owner starts it |
| Free GitHub Actions backup workflows | Owner/CI | already configured | B7 (operations readiness) | Existing scheduled workflows run on push; restore drill weekly |
| Free uptime monitor for `/api/health` | Owner | days | B7 (operations readiness) | External free ping can be added later; not a code blocker |
| Render free web service + dashboard config | Owner | already configured | all Bolts (deploy) | Rollback by redeploying the previous successful Render build |
| Vercel Hobby preview environment | Owner | already configured | all Bolts (previews) | Previews optional; production remains Render free |
| External scheduler invocation of `/api/daily-cycle/tick` at 09:00 IST | Owner/CI | days | B7 (daily run) | Dedicated scheduler credential required; route returns 401 without it; no separate worker/paid service |

## Risk register (tackle early)

- **Payment/evidence correctness:** refund/chargeback invalidates success evidence; delivery failure must not be counted as success; attribution validity (own `/go/[token]` clicks only; invalid/expired code errors and blocks attributed checkout; missing/continue-without-code unattributed) must be tested with real Commerce paths (B5).
- **Cap/pause fail-closed:** unreadable cap/pause state treated as paused; no model spend or external action; middleware security gap fixed and verified (B2).
- **Permission enforcement:** four modes internal-only; Ask Every Time 24h expiry; Allow Once single execution/24h; Allow Automatically bounded; no mode bypasses public approval (B2).
- **Middleware security gap:** `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick` and `/api/daily-cycle/tick` must reach handlers without Origin; owner console writes remain protected (B2/B7).
- **Offer publish/checkout gate:** offer must be accepted (may stay Unpublished) before publish; checkout requires Published + individually approved publication action + approved product file version (B3/B5).
- **Retention/privacy:** 90-day operational buyer data deletion/anonymisation; statutory accounting retention with legal basis; manual access/erasure process documented/tested before go-live (B5).
- **Scope/budget:** no paid ads/services/recurring fees, no app-store build, Render free prod, Vercel previews only, ₹100–500 one-time tooling budget, ₹10/day and ₹500 lifetime model caps (all Bolts).

## Confidence hypotheses per Bolt

- **B1:** "The core first-rupee loop wiring hangs together end-to-end with stubbed external integrations; later Units can replace seams without rework."
- **B2:** "Permission modes and money-cap fail-closed behaviour enforce the fences; no unauthenticated machine write reaches handlers."
- **B3:** "Offer publication/checkout activation is explicit and audited; nothing public without approval; self-eval refuses weak drafts."
- **B4:** "Publish is idempotent and reconciled; insights permission failure is clear and never fabricates metrics."
- **B5:** "Payment/evidence path is correctly attributed and fail-closed; buyer flow works end-to-end."
- **B6:** "One evidence-based change per 30-day window and an honest no-sale verdict."
- **B7:** "Daily 09:00 IST run is idempotent and fail-closed; scheduler rejected without credential."

## Checkpoints

- Construction checkpoints are enabled for this intent; one checkpoint after each completed Unit inside a multi-Unit Bolt, plus the skeleton checkpoint for B1.
- The walking skeleton (B1) completes all applicable design stages and Code Generation before later Bolts.
- Ordinary completion approvals follow the Construction autonomy choice (recorded for this intent); Plan Approval, summary confirmation, verification command selection and failures remain human stops.