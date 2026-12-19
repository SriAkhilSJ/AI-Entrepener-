# Bolt Plan — 261217-first-rupee

## Sources

- [units] `inception/units-generation/unit-of-work.md`, `unit-of-work-dependency.md`, `unit-of-work-story-map.md`, `traceability.json`
- [components] `inception/domain-design/components.md`, `decisions.md`
- [requirements] `inception/requirements-analysis/requirements.md`
- [stories] `inception/user-stories/stories.md`
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`
- [contracts] `inception/contract-design/contract-summary.md`
- [practices] `inception/practices-discovery/team-practices.md`
- [questions] `inception/delivery-planning/delivery-planning-questions.md` (Q1–Q6: Q1 D recommend walking-skeleton-first, Q2 A, Q3 A, Q4 A, Q5 A, Q6 A; summary confirmed with clarifications; plan revised and approved)

## Evidence classification

- **Verified findings:** approved 9-unit dependency DAG (cycle-free, 21 edges), 31 stories mapped to units, all units `service` kind, single Next.js 15 monolith deployable on Render free web service, two-person team with one owner account, test-after posture with 80% coverage floor, walking skeleton enabled.
- **Estimates:** WSJF scores use (0.4 × Value + 0.4 × Time Criticality + 0.2 × Risk Reduction) / Size on a 1–5 scale; sizes and scores are planning estimates, not measurements.
- **Assumptions:** serial Construction execution with a checkpoint after each completed Unit; stubbed external integrations in tests; no live external calls in tests.
- **Recommendations:** Bolt grouping and WSJF scores are planning recommendations for the owner's approval; Delivery Planning chooses the economic path.
- **Unknowns:** exact owner setup durations (days) and which Bolt surfaces the first real payment in production.

## WSJF scoring model (approved Q2 A)

Score = (0.4 × Value + 0.4 × Time Criticality + 0.2 × Risk Reduction) / Size, with each factor scored 1–5. Higher score = higher priority. Delivery sequencing may override the calculated ranking for walking-skeleton, risk-first or dependency reasons; the rationale for each override is recorded in `risk-and-sequencing-rationale.md`.

## Bolt sequence

### B1 — `B1-loop-skeleton` (walking-skeleton slice)

- **Included Unit(s) of Work:** U1 `u1-loop-skeleton`.
- **Walking-skeleton marker:** Yes — first dependency-resolved Unit (`depends_on: []`); this Bolt is the thin end-to-end slice and completes all applicable design stages and Code Generation before later Bolts.
- **Definition of Done:**
  - U1 integration contracts/wiring across existing components with stubbed external seams (model provider, Instagram, Razorpay, scheduler) and U1-internal integration fixtures/contract tests.
  - One minimal happy path: setup gate → offer acceptance → one content draft → self-evaluation → owner approval → publish with referral code → metrics → paid transaction/evidence path.
  - Contract tests for payment idempotency, refunds, chargebacks, attribution, delivery failure and first-rupee evidence seams (stubbed external integrations) — establishes expected behaviour and integration contracts only (not production-risk proof).
  - Existing tests remain green; no duplicate domain implementations owned by U2–U9.
- **Confidence hypothesis:** "The core first-rupee loop wiring hangs together end-to-end with stubbed external integrations; later Units can replace seams without rework."
- **Expected demo:** Sign in → setup gate → accept offer → one draft → approval → publish with referral code (stubbed) → metrics + paid transaction/evidence (stubbed) with green tests.

### B2 — `B2-foundation-security-console`

- **Included Unit(s) of Work:** U2 `u2-foundation-security-console`.
- **Walking-skeleton marker:** No.
- **Definition of Done:**
  - Foundation permission-mode subsystem (PermissionModeSetting, PermissionRequest, PermissionGrant), four modes, Ask Every Time lifecycle, Allow Once/Allow Automatically bounds, enforcement check contract, audit without secrets.
  - Immediate permanent deletion of stored Instagram token on disconnect/revocation, triggered by InstagramChannel, completion confirmed.
  - Middleware `PUBLIC_API` exemption fix for `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick` and `/api/daily-cycle/tick`; edge auth boundaries (owner session + same-origin for console writes; provider signature for webhooks; dedicated scheduler credential for ticks; unauthenticated rejected).
  - Runtime fail-closed cap/pause state (`PauseState`, unreadable → treated as paused, no spend/external action) and caps view (₹10/day IST, ₹500 lifetime, integer paise).
  - Console shell/sign-in/Settings screens with `PermissionModeForm`, `PermissionRequestCard`, `CapReachedBanner`, `SetupChecklistCard`, `SetupProgress`; sign-in single-owner landing `/console/approvals`; no sign-up path.
  - Security/permission enforcement tests: token deletion, middleware 403/401, permission modes, cap fail-closed.
  - Accessibility/axe coverage for its screens/components.
- **Confidence hypothesis:** "Permission modes and money-cap fail-closed behaviour enforce the fences; no unauthenticated machine write reaches handlers."
- **Expected demo:** Settings permission mode saved; Queue setup card and permission cards; Dashboard cap banner; middleware tests green.

### B3 — `B3-research-content-offer-approval`

- **Included Unit(s) of Work:** U3 `u3-research-offer-studio`, U4 `u4-content-referral-approval`.
- **Walking-skeleton marker:** No (checkpoints after U3 and U4 inside the Bolt).
- **Definition of Done:**
  - U3: cited research with source links/dates, unknowns labelled; offer reasoning + Propose another; Offer Published/Unpublished lifecycle; Publish/Unpublish owner commands with individual approval; ProductFileVersion upload/approve/version history; Research & Offer and Studio product-file UI.
  - U4: proposal types (static image, carousel, simple/silent reel; no replies/comments/DMs/audio-motion reels); per-proposal `ReferralCode`; self-evaluation R1–R7 + quality checks fail-closed with refusal/failed checks/correction; approval/edit/reject transitions with version/hash binding; Request Draft limits (3 per rolling 7 days); Queue screen + components (`ProposalCard`, `ProposalEditPanel`, `RejectProposalDialog`, `RequestDraftButton`, `PublishFailureCard`, filters); setup gate rendering/withholding proposals; audit entries without secrets for edits and owner-requested drafts.
  - Offer-publication and checkout-activation gate tests before enabling live operations.
  - Accessibility/axe coverage for Research & Offer, product-file and Queue screens.
- **Confidence hypothesis:** "Offer publication/checkout activation is explicit and audited; nothing public without approval; self-eval refuses weak drafts."
- **Expected demo:** Accept offer; upload/approve PDF; draft appears; owner approves; publish gate unavailable until file approved; rejection/edit flows work.

### B4 — `B4-publish-insights`

- **Included Unit(s) of Work:** U5 `u5-instagram-publish-insights`.
- **Walking-skeleton marker:** No.
- **Definition of Done:**
  - Instagram OAuth incl. `instagram_business_manage_insights`; publish approved exact version/idempotent/reconciled/limits/plain errors; pre-publish gate (accepted offer may remain Unpublished); insights for loop-published posts only, fail-clear/no fabricated metrics; webhook dedupe; no DM automation; token deletion trigger/confirm.
  - Production Instagram publish/insights behaviour tests (through stubbed provider seams, no live calls).
  - Accessibility/axe coverage for any UI surfaces touched by this Unit.
- **Confidence hypothesis:** "Publish is idempotent and reconciled; insights permission failure is clear and never fabricates metrics."
- **Expected demo:** OAuth connection (stubbed), publish success/failure reason+retry, insights collected or clearly missing, webhook dedupe.

### B5 — `B5-learning-playbook-suggestion-verdict`

- **Included Unit(s) of Work:** U7 `u7-learning-playbook-suggestion-verdict`.
- **Walking-skeleton marker:** No.
- **Definition of Done:**
  - Metrics vault with "not yet measured" (never 0); playbook read-only entries/evidence including payment/delivery/owner-confirmation/timing and next-experiment entry.
  - Single suggestion slot with evidence/source metrics/reasoning/expected outcome before Accept/Skip; Accept records change with evidence and hands accepted change to U4 via contract; Skip records decision; slot closes for rest of 30-day window.
  - 30-day verdict reusing same slot (never a second suggestion) with evidence summary, suggested change, Accept/Decline; verified-sale verdict display when complete; incomplete evidence yields no verified success.
  - Published & Metrics learning sections (`MetricsCard`, `SuggestionSlot`, `VerdictPanel`); Playbook screen (`PlaybookEntry`); Dashboard learning-summary/30-day-window DTO for U6 composition.
  - Accessibility/axe coverage for its screens/components.
- **Confidence hypothesis:** "One evidence-based change per 30-day window and an honest no-sale verdict."
- **Expected demo:** Metrics show "not yet measured"; suggestion slot shows evidence; Accept/Skip; Playbook records; verdict slot replaces suggestion.

### B6 — `B6-commerce-evidence-buyer-pages`

- **Included Unit(s) of Work:** U6 `u6-commerce-referral-delivery-evidence`.
- **Walking-skeleton marker:** No.
- **Definition of Done:**
  - Referral `/go` validation + `/go/[token]` click-out click-only; buyer pages `/go` (`ReferralEntryForm`) and `/buy/[token]` states; checkout/payment gate (Published + individual approval + approved file); signed Razorpay webhook paid transaction only; refunds/chargebacks; delivery grants/pending/failed/retry (`DeliveryPendingRow`, `[Resend download link]`); privacy/retention/erasure; owner confirmation + FirstRupeeEvidence verified sale; Published & Metrics evidence/delivery panels; Dashboard composition (30-day window, activity summary, hosting U2 components and U5/U7 DTOs).
  - Production Commerce payment/refund/chargeback/delivery/attribution/first-rupee evidence behaviour tests (through stubbed provider seams, no live calls).
  - Accessibility/axe coverage for `/go`, `/buy/[token]` and its Published & Metrics panels and Dashboard screen.
- **Confidence hypothesis:** "Payment/evidence path is correctly attributed and fail-closed; buyer flow works end-to-end."
- **Expected demo:** Published post with code; buyer uses `/go` code; checkout/payment → delivery pending/failed/retry; evidence panel and first-rupee verdict pending; refund/chargeback invalidates success.

### B7 — `B7-daily-run-scheduler`

- **Included Unit(s) of Work:** U8 `u8-daily-cycle-orchestrator`, U9 `u9-scheduler-operations`.
- **Walking-skeleton marker:** No (checkpoints after U8 and U9 inside the Bolt).
- **Definition of Done:**
  - U8: `DailyCycleOrchestrator` + `DailyRunRecord`; preflight checks (integrations, permissions, cap/pause state, pending work) fail-closed; calls U5 insights (only when `instagram_business_manage_insights` granted; missing permission recorded; no metrics fabricated); calls U7 suggestion/verdict; checks U4 drafting allowance (max 3 new post proposals per rolling 7 days); respects owner approval and caps; never publishes or activates offer; audit entry without secrets.
  - U9: scheduler ingress route `/api/daily-cycle/tick`; dedicated scheduler credential validation delegated to Foundation (rejects missing/invalid; no owner session or Origin required); 09:00 IST (Asia/Kolkata) schedule; invoke U8 entry; readiness/ops status; preserves existing Operations backup/readiness; free-tier only.
  - Daily run idempotency (one run per project per IST date), fail-closed cap/pause, scheduler 401 handling, no auto-publish/activate.
  - Accessibility/axe coverage where applicable.
- **Confidence hypothesis:** "Daily 09:00 IST run is idempotent and fail-closed; scheduler rejected without credential."
- **Expected demo:** Trigger tick with valid credential → run record + audit; second tick same day returns `already_ran` (200); missing credential 401; no publish/offer activation.

## WSJF table

| Bolt | Units | Value | Time criticality | Risk reduction | Size | Score (0.4V+0.4T+0.2R)/Size |
|---|---|---|---|---|---|---|
| B1 | U1 | 5 | 5 | 5 | 3 | 1.67 |
| B2 | U2 | 4 | 4 | 5 | 3 | 1.40 |
| B3 | U3, U4 | 4 | 3.5 | 3.5 | 3 | 1.23 |
| B4 | U5 | 4 | 4 | 5 | 2 | 2.10 |
| B5 | U7 | 3 | 2 | 3 | 3 | 0.87 |
| B6 | U6 | 4.5 | 4 | 5 | 3 | 1.47 |
| B7 | U8, U9 | 3 | 3 | 3.5 | 2 | 1.55 |

## Proposed economic sequence (for approval)

B1 (walking-skeleton-first) → B2 (risk-first security/money boundaries) → B3 → B4 → B5 → B6 → B7, honoring the Unit dependency DAG. B1 and B2 are both roots but are sequenced serially per Q4 A. B4's higher WSJF score does not override B3 (B4 depends on B3/U3); B2's lower score does not override B1 (B1 is the walking skeleton); B5 follows B4; B6 follows B5 (U6 depends on U7); B7 follows B6/U8's prerequisites. Delivery Planning chooses the economic path; this DAG remains topology only.

## Construction checkpoints

- New workflows start with **Construction Checkpoints: enabled**, **Construction Iteration: unit-major**, **Construction Execution: serial** (one Unit at a time with verified completion checkpoint). Walking skeleton (B1) completes all applicable design stages and Code Generation before later Bolts.
- Proposed construction verification command (requires owner approval later): `npm run ci` (typecheck → lint → no-live guard → coverage → build → console budget → e2e → console timing) against PGlite fixtures; all test levels required by the testing posture (unit/integration/e2e) must run; live external calls remain stubbed (no `INSTAGRAM_LIVE`/`RAZORPAY_LIVE`/model live flags). If a required level cannot run on this machine, state that gap in the Approve option rather than silently narrowing the command.