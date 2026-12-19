# Units Generation — Unit of Work

## Sources

- [components] `inception/domain-design/components.md` (10 components, 32 entities, ADR-001–ADR-011)
- [decisions] `inception/domain-design/decisions.md`
- [requirements] `inception/requirements-analysis/requirements.md`
- [stories] `inception/user-stories/stories.md` (US1–US9, 31 stories)
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`
- [questions] `inception/units-generation/units-generation-questions.md` (Q1–Q6 all answered A, summary confirmed; plan revised and approved)

## Decomposition approach

Nine domain-aligned feature units inside the existing single Next.js 15 monolith deployable. All units are `service` units shipped together on the existing Render free web service (Vercel Hobby previews only); no separate worker, queue service, broker or paid service. Units integrate through existing typed module/service function calls and shared transactional database/outbox boundaries between the existing u1–u9 modules. Medium vertical slices: each unit is independently testable, owns its acceptance criteria and tests, and is buildable in a few days.

The walking skeleton is enabled (team practices). `U1 — u1-loop-skeleton` is the first dependency-resolved unit (no dependencies): a thin end-to-end integrated slice proving the core first-rupee loop wiring across existing components with stubbed external integrations in tests. It owns integration contracts/wiring, shared integration fixtures/contract tests and one minimal happy path only; it does not duplicate the domain implementations owned by U2–U9, and later units deepen and replace the skeleton seams.

## Unit definitions

| Unit ID | Directory | Kind | Complexity | Deployment model |
|---|---|---|---|---|
| U1 | `u1-loop-skeleton` | service | L | shared (single monolith deployable) |
| U2 | `u2-foundation-security-console` | service | L | shared (single monolith deployable) |
| U3 | `u3-research-offer-studio` | service | L | shared (single monolith deployable) |
| U4 | `u4-content-referral-approval` | service | L | shared (single monolith deployable) |
| U5 | `u5-instagram-publish-insights` | service | M | shared (single monolith deployable) |
| U6 | `u6-commerce-referral-delivery-evidence` | service | L | shared (single monolith deployable) |
| U7 | `u7-learning-playbook-suggestion-verdict` | service | L | shared (single monolith deployable) |
| U8 | `u8-daily-cycle-orchestrator` | service | M | shared (single monolith deployable) |
| U9 | `u9-scheduler-operations` | service | M | shared (single monolith deployable) |

### U1 — `u1-loop-skeleton` (service, L)

- **Description:** Thin end-to-end walking-skeleton slice proving the core first-rupee loop wiring end-to-end through existing components, with stubbed external integrations in tests.
- **Boundaries:** Integration contracts and wiring across existing components only; one minimal happy path through setup, offer acceptance, draft, approval, publishing, metrics and payment/evidence; stubbed external integrations in tests; shared integration fixtures and contract tests. Does **not** duplicate domain implementations owned by U2–U9; later units deepen and replace the skeleton seams.
- **Responsibilities:**
  - Integration contracts/wiring across existing components (Foundation → Runtime → Brain/ContentStudio → InstagramChannel → Commerce → Learning → Console)
  - One minimal happy-path integration test flow: setup gate → offer acceptance → one draft → self-evaluation → owner approval → publish with referral code → metrics → paid transaction/evidence path (external seams stubbed)
  - U1-internal integration fixtures and contract tests for its own slice only (not imported by later units)
  - Smoke-level wiring of setup checklist/gate checks, permission checks, offer publish gate, buyer `/go` attribution seam and evidence seam (minimal; no duplicate domain policy)
- **Deployment model:** shared monolith deployable.
- **Implementation notes/constraints:** Keep stubs at the existing runtime seams (Instagram, Razorpay, model provider, scheduler); no live external calls in tests; existing suite stays green; U1's fixtures and contract tests are internal to U1 and are not imported by later units. Later units replace skeleton seams with real implementations independently; no unit depends on U1 code.

### U2 — `u2-foundation-security-console` (service, L)

- **Description:** Foundation security/permission core plus Console sign-in, Settings and shared setup-gate/caps UI components.
- **Boundaries:** Foundation permission-mode subsystem and entities (PermissionModeSetting, PermissionRequest, PermissionGrant), immediately delete Instagram token on disconnect/revocation, middleware PUBLIC_API exemption fix, edge auth boundaries (owner session+same-origin for console writes; provider signature for webhooks; dedicated scheduler credential for ticks; reject unauthenticated); Runtime fail-closed cap/pause state + caps view; Console shell/navigation/sign-in/Settings screens and shared setup-gate/caps components (Dashboard screen composition belongs to U6).
- **Responsibilities:**
  - Foundation permission-mode system: four modes, Ask Every Time request lifecycle (Queue card data, pause, approve/deny/24h expiry), Allow Once single execution/24h expiry, Allow Automatically bounds, record scope/decision/timestamp/expiry, enforcement check contract for gated components
  - Immediate permanent deletion of stored Instagram access token from SecretRecord on owner disconnect/revocation, triggered by InstagramChannel, completion confirmed, audit without token
  - Edge request boundary + middleware `PUBLIC_API` exemption fix for `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick` **and the new daily-cycle scheduler route `/api/daily-cycle/tick`** (so machine calls without Origin reach handlers while owner console writes stay protected)
  - Runtime fail-closed cap/pause state (unreadable → treated as paused, no spend/external action) and caps view (₹10/day IST reset, ₹500 lifetime, integer paise)
  - Console shell/navigation/accessibility baseline, single-owner sign-in `/signin` (no sign-up/second-account path) landing on `/console/approvals`
  - Settings screen `/console/settings` with `PermissionModeForm`, connection status incl. insights permission, caps progress (no cap banner here), and the ordered four setup steps/checklist (done/pending, where each connects) when connections are incomplete
  - `CapReachedBanner` component (sole host capability; consumed/rendered exclusively by U6's Dashboard screen), `SetupChecklistCard` and `SetupProgress` components (ordered four steps, done/pending, where each connects; rendered by U4 Queue, U6 Dashboard and U2 Settings), `PermissionRequestCard` component on Queue
  - Accessibility/responsive implementation and axe coverage for its screens/components (console shell, sign-in, Settings, and the U2-owned Dashboard components)
- **Deployment model:** shared monolith deployable.
- **Implementation notes/constraints:** Foundation owns security boundaries; no permission mode bypasses public approval; secrets never logged; `--tap: 44px` plus `.console-button`/`.console-button-icon` 44×44 fix applied; UI uses console primitives per refined mockups.

### U3 — `u3-research-offer-studio` (service, L)

- **Description:** Cited research, offer proposal/publication lifecycle and product-file versioning with their screens.
- **Boundaries:** Brain research reports/strategy/decision records and grounded questions; Commerce Offer lifecycle Published/Unpublished, explicit audited owner Publish/Unpublish commands, checkout activation gate state, ProductFileVersion metadata/approval (bytes remain in Runtime MediaStore); Research & Offer screen and Studio product-file UI.
- **Responsibilities:**
  - Brain cited research (source links/dates, unknowns labelled, no fabricated numbers), offer reasoning, Propose another, decision records
  - Commerce Offer: acceptance is internal only (offer stays Unpublished); `Publish Offer & Activate Checkout` requires individual owner approval regardless of permission mode, allowed only when offer details + approved ProductFileVersion exist, transitions Unpublished → Published and activates checkout; `Unpublish Offer & Disable Checkout` immediately removes pay CTA and blocks new purchases; only states Published/Unpublished
  - ProductFileVersion: upload/supply final PDF/template in private store, approve version, version history; new checkouts/grants reference approved version; existing grants keep referenced version
  - Research & Offer screen `/console/projects/[projectId]/brain` with `OfferDecisionCard`, `PublishOfferDialog`, `UnpublishOfferDialog`; Studio product-file area `/console/projects/[projectId]/studio` with `ProductFileVersionPanel`
  - Accessibility/responsive implementation and axe coverage for Research & Offer and product-file UI
- **Deployment model:** shared monolith deployable.
- **Implementation notes/constraints:** All model calls through Runtime ProviderHub/Ledger; source links safe; offer state single source of truth in Commerce; existing file bytes/grant semantics preserved.

### U4 — `u4-content-referral-approval` (service, L)

- **Description:** Content proposals, referral codes, self-evaluation, owner approval/edit/reject and Queue screen.
- **Boundaries:** ContentStudio proposals/types, ReferralCode generation/embedding, render orchestration, self-evaluation R1–R7 + quality checks, ReviewDesk/ApprovalGate version/hash binding, rolling 7-day draft limits; Console Queue screen and its action components.
- **Responsibilities:**
  - Content proposal types only (static image, carousel, simple/silent reel; no replies/comments/DMs/audio-motion reels)
  - Unique short `ReferralCode` per proposal embedded in creative and caption before approval
  - Self-evaluation against R1–R7 and quality checks before Queue; fail closed; refused drafts withheld, failed checks recorded, correction/regeneration allowed
  - Approval states/filters: Pending; Approved includes Approved/Publishing/Published/Publish failed; Rejected; approve bound to exact version/hash single-use; editing Pending/Rejected/Approved-unpublished invalidates prior approval and re-evaluates (pass→Pending, fail→Rejected visible editable); reject dialog moves to Rejected with optional reason
  - Request Draft control on Queue with rolling 7-day limit (max 3 new post proposals) and owner-requested drafting same limit
  - Apply an accepted suggestion/change from U7 to subsequent draft proposals via the U7→U4 accepted-change contract (recording evidence and keeping owner approval in the Queue)
  - Write audit entries without secrets via U2's audit writer for proposal edits and owner-requested drafts (AC1.5.12/AC1.5.14)
  - Queue screen `/console/approvals` with `ProposalCard`, `ProposalEditPanel`, `RejectProposalDialog`, `RequestDraftButton`, `PublishFailureCard` (plain failure reason + retry; item stays unpublished); shared filter frame
  - Queue renders U2's `SetupChecklistCard` during first-run and withholds/hides content proposals until the setup gate passes (setup, permissions/caps saved and offer accepted), showing the missing prerequisite per U2's gate result
  - Accessibility/responsive implementation and axe coverage for Queue incl. mobile quick approve/reject 44×44 px targets
- **Deployment model:** shared monolith deployable.
- **Implementation notes/constraints:** No publication without fresh owner approval; permission checks via U2 contract; offer acceptance via U3 contract before proposals queue; render/eval through Runtime; 3/week limit enforced across daily and owner-requested drafts.

### U5 — `u5-instagram-publish-insights` (service, M)

- **Description:** Instagram connection, approved publishing, insights collection and webhook handling.
- **Boundaries:** InstagramChannel OAuth connection (basic, content_publish, manage_insights), publish approved exact version with idempotency/reconciliation/limits/plain errors, pre-publish setup gate, insights for loop-published posts only, signed webhook intake/dedupe, connection guard. No new dedicated screen; supplies data to U4/U7 and uses U2/U4/U3 contracts.
- **Responsibilities:**
  - Instagram professional account connection/reconnect incl. `instagram_business_manage_insights`; personal account clearly rejected; missing/unavailable insights permission fails setup clearly and collects no metrics (never fabricates)
  - On owner disconnect or token revocation, trigger Foundation (U2) to immediately and permanently delete the stored Instagram access token from SecretRecord, confirm deletion completion to the owner, and ensure audit records the event without logging the token (AC1.5.3/NFR1)
  - Publish owner-approved exact version/hash via ApprovalGate; media at public URL, JPEG images, container published within 24h, daily limit read live via `content_publishing_limit`; stable operation/idempotency key, reconcile uncertain outcomes before retry (never blind republish); failures show plain reason, retry path, item stays unpublished
  - Pre-publish setup gate: setup complete + permissions/caps saved + offer accepted (offer may remain Unpublished); missing prerequisite blocks publish and is shown
  - Insights for loop-published posts only: reach/saves/clicks/sales with timestamps; unavailable metric appears "not yet measured", never 0; only own `/go/[token]` click-outs count as clicks
  - Raw-body HMAC webhook intake with deterministic dedupe; no DM automation, no replies, no historical account content reading
  - Emits InsightSnapshot/metrics facts consumed by U7
- **Deployment model:** shared monolith deployable.
- **Implementation notes/constraints:** Only caller of Instagram Graph API; live-call refusal in tests (`INSTAGRAM_LIVE=1` + keys); permission checks via U2; all failures keep items unpublished; no auto-publish.

### U6 — `u6-commerce-referral-delivery-evidence` (service, L)

- **Description:** Referral attribution, checkout/payment/delivery, privacy/retention, first-rupee evidence, buyer pages and Dashboard screen composition.
- **Boundaries:** Commerce referral validation on `/go`, `/go/[token]` click-out, attribution token carry, checkout/payment gate, signed Razorpay webhook paid transaction only, refunds/chargebacks, delivery grants/pending/failed/retry, V1 data retention/erasure, OwnerConfirmation/FirstRupeeEvidence verified sale; legacy buyer pages `/go` and `/buy/[token]`; Published & Metrics evidence/delivery UI components; Dashboard screen composition consuming U2/U5/U7 DTOs/components; enqueues facts via U7 fact-intake contract (Commerce→Learning).
- **Responsibilities:**
  - Referral code validation on `/go` before checkout; valid → attribution token into Razorpay order/payment record and attributed to post; invalid/expired → clear error, attributed checkout prevented, correction allowed; missing code → explicit guidance + distinct `[Continue without a code]` control, checkout proceeds unattributed and not counted against any post; `/go` is new code-entry page (not redirect); `/go/[token]` existing click-out records click activity only and never creates sale/payment/revenue without verified payment evidence
  - Checkout/payment activation gate: offer Published via individually approved publish action + approved ProductFileVersion + setup/permissions/caps complete; buyer page `/buy/[token]` shows single "coming soon" (no pay CTA) when Unpublished/missing approved file; pay CTA only when both conditions satisfied
  - Signed raw-body Razorpay payment webhook verifies HMAC, dedupes, records verified paid transaction only (amount/date/offer/post code); unsigned/invalid rejected safely; pending/failed/refunded/chargeback never success; webhook idempotency/reconciliation/integer paise
  - Delivery grant for approved product version with expiry/download limits; delivery confirmation recorded on buyer open/download; pending shown pending not recorded via `DeliveryPendingRow` with `[Resend download link]` recovery control; failed → buyer plain message + Retry, owner alert "Payment received — delivery failed" with [Retry delivery] confirmation dialog on Published & Metrics
  - Privacy/retention/erasure: V1 data inventory only (no card/bank details/unnecessary buyer contact info); delete/anonymise operational buyer delivery data 90 days after completion; keep legally required accounting records for verified statutory period with legal basis; documented/tested manual access/erasure process; pre-go-live verification criteria
  - Owner stranger/loop confirmation (positive/negative reason) and FirstRupeeEvidence: verified sale requires payment + delivery + valid attribution + owner confirmations inside 30-day window; payment alone never completed sale/revenue; unattributed/invalid payments cannot count toward first-rupee milestone; late confirmation cannot convert verdict; outstanding delivery obligation still fulfilled
  - Enqueue evidence/metrics facts via U7's fact-intake contract (Commerce→Learning direction per ADR-005/components.md; U6 depends on U7, U7 does not call U6)
  - Buyer pages: `/go` `ReferralEntryForm` and `/buy/[token]` buyer-page states (coming soon, published/pay, paying, payment succeeded/delivery ready, delivery failed, payment failed) using legacy `src/ui` primitives, including `ReferralAttributionNote`; Published & Metrics components `EvidenceConfirmationPanel`, `DeliveryFailureAlert`, `DeliveryPendingRow` and `[Resend download link]` recovery control
  - Dashboard screen `/console/projects/[projectId]` composition: 30-day window (day 0 of 30 starting at first published post), recent activity/learning summary, hosting U2's `CapReachedBanner` (sole host), `SetupProgress`, `SetupChecklistCard` and caps view; consumes U2 caps/setup DTO, U5 published-post DTO and U7 learning-summary/30-day-window DTO (U6 already depends on U2, U5 and U7; no cycle)
  - Accessibility/responsive implementation and axe coverage for `/go`, `/buy/[token]`, its Published & Metrics panels and its Dashboard screen
- **Deployment model:** shared monolith deployable.
- **Implementation notes/constraints:** Razorpay live-call refusal in tests; all money integer paise; outbox fact emission to U7; existing media delivery grants reused; no card/bank storage; buyer PII minimal.

### U7 — `u7-learning-playbook-suggestion-verdict` (service, L)

- **Description:** Metrics vault, playbook, single suggestion slot, 30-day verdict and Published & Metrics/Playbook learning surfaces.
- **Boundaries:** Learning metrics projection/rollups, playbook entries, single SuggestionSlot, ExperimentVerdict, weekly analysis/experiments/plan-change via existing ReviewDesk; Published & Metrics learning UI and Playbook screen.
- **Responsibilities:**
  - Idempotent metrics projection from U5/U6 facts; `measured:false` shown as "not yet measured", never 0; no PII/payload logs
  - Playbook entries/evidence read-only, including payment/delivery/owner-confirmation/timing display and next-experiment entry; no Accept/Skip actions on Playbook screen
  - Single suggestion slot: one evidence-based suggestion per 30-day window showing supporting evidence, source metrics, reasoning, expected outcome before Accept/Skip; Accept records change with evidence, closes slot and hands the accepted change to U4 via the U7→U4 accepted-change contract for subsequent draft proposals; Skip records decision and closes slot; slot closed for rest of window
  - 30-day verdict (`ExperimentVerdict`) reuses the same suggestion slot (never a second suggestion) with evidence summary, suggested change, Accept/Decline; verified-sale verdict display when complete; verdict when deadline passes with incomplete evidence yields no verified success
  - Provide learning-summary and 30-day-window read DTOs for U6's Dashboard screen (U7 owns the data and DTO; U6 composes the screen)
  - Published & Metrics learning sections/components: `MetricsCard`, `SuggestionSlot`, `VerdictPanel`; Playbook screen with `PlaybookEntry`; Playbook route `/console/projects/[projectId]/brain` read-only learning view
  - Weekly analysis/experiments/plan-change proposals via existing ReviewDesk; permission-mode enforcement through U2 contract for analysis/playbook updates
  - Accessibility/responsive implementation and axe coverage for its screens/components
- **Deployment model:** shared monolith deployable.
- **Implementation notes/constraints:** No external calls/provider spend; bounded tick; honest NotEnoughData; never show fabricated metrics or revenue; permissions checked via U2.

### U8 — `u8-daily-cycle-orchestrator` (service, M)

- **Description:** New thin DailyCycleOrchestrator for daily execution logic and coordination of the once-daily loop run.
- **Boundaries:** DailyCycleOrchestrator component and DailyRunRecord entity; daily execution logic/coordination; calls U2 cap/pause/permission, U4 drafting-allowance, U5 insights, U7 suggestion/verdict; never publishes content or activates an offer; credential validation delegated to Foundation (U2); scheduler invocation/operational schedule owned by U9.
- **Responsibilities:**
  - `DailyCycleOrchestrator` runs at most once daily for 09:00 IST (Asia/Kolkata) when invoked by scheduler integration; idempotent DailyRunRecord
  - Preflight: checks integrations, permissions, cap/pause state (fail closed: unreadable/unavailable state treated as paused, no model spend or external action) and pending work
  - Calls InstagramChannel (U5) for insights for loop-published posts only when `instagram_business_manage_insights` granted; missing permission recorded, no metrics fabricated
  - Calls Learning (U7) to evaluate suggestion within single slot and generate 30-day verdict when due
  - Respects drafting allowance (max 3 new post proposals per rolling 7 days incl owner-requested) and U2 caps; respects owner approval requirements; never publishes or activates offer automatically
  - Records DailyRunRecord + audit entry without secrets; scheduler credential validation delegated to Foundation security boundary
- **Deployment model:** shared monolith deployable (no separate worker).
- **Implementation notes/constraints:** No auto-publish; external calls only through owning units; fail-closed; once-daily idempotency by IST date; timezone independent of server.

### U9 — `u9-scheduler-operations` (service, M)

- **Description:** Scheduler ingress and operational integration for the daily 09:00 IST run, extending existing Operations component.
- **Boundaries:** Scheduler invocation/operational integration including 09:00 IST (Asia/Kolkata) schedule configuration and tick route/scheduler ingress wiring inside the existing monolith; delegates credential validation to Foundation (U2 security boundary) and execution/coordination to U8 `DailyCycleOrchestrator`; existing Operations backup/restore/readiness/monitoring unchanged; no separate worker/paid service.
- **Responsibilities:**
  - Owns or explicitly delegates scheduler invocation/operational integration for exactly one daily run at 09:00 IST using Asia/Kolkata time zone
  - Owns the dedicated scheduler ingress route **`/api/daily-cycle/tick`**; U2 Foundation's `PUBLIC_API` exemption includes this route; authentication uses the dedicated scheduler credential delegated to Foundation (rejects missing/invalid credential; no owner session or browser Origin required)
  - Operational schedule configuration/documentation (free-tier compatible; no paid scheduler/worker service)
  - Invokes U8 DailyCycleOrchestrator entry point and surfaces operational status/readiness; preserves existing Operations backup/readiness behavior
- **Deployment model:** shared monolith deployable (operations run via existing free-tier scheduler/external ping; no new service).
- **Implementation notes/constraints:** No paid services; scheduler credential secret redacted; only invokes U8; does not itself collect insights/draft/publish; timezone fixed Asia/Kolkata.

## Screen, control and command ownership

| Screen / control / command (refined mockups) | Owning Unit(s) | Notes |
|---|---|---|
| `/signin` owner sign-in | U2 | Existing Email+Password form; success lands `/console/approvals`; no sign-up path |
| Queue `/console/approvals` (filters, cards, approve/reject/edit, Request Draft) | U4 | Screen + `ProposalCard`, `ProposalEditPanel`, `RejectProposalDialog`, `RequestDraftButton`, `PublishFailureCard`; filters Pending/Approved/Rejected |
| `PermissionRequestCard` on Queue | U2 | Permission Ask Every Time cards |
| `SetupChecklistCard` (Queue first-run, Settings) / `SetupProgress` (Dashboard, Settings) | U2 components, rendered by U4 (Queue), U6 (Dashboard), U2 (Settings) | Setup readiness gate UI |
| Dashboard `/console/projects/[projectId]` | U6 (screen composition, 30-day window, activity summary) with U2 components (`CapReachedBanner` sole host, `SetupProgress`, caps view) and U7 learning-summary/30-day-window DTO | U6 composes screen; consumes U2 caps/setup DTO, U5 published-post DTO, U7 learning/window DTO |
| Research & Offer `/console/projects/[projectId]/brain` | U3 | `OfferDecisionCard`, `PublishOfferDialog`, `UnpublishOfferDialog`, cited research, Propose another |
| Published & Metrics `/console/projects/[projectId]/studio` — metrics/suggestion/verdict | U7 | `MetricsCard`, `SuggestionSlot`, `VerdictPanel` |
| Published & Metrics — evidence/delivery panels | U6 | `EvidenceConfirmationPanel`, `DeliveryFailureAlert`, `DeliveryPendingRow` and `[Resend download link]` recovery control |
| Playbook `/console/projects/[projectId]/brain` (read-only learning view) | U7 | `PlaybookEntry`, next-experiment entry; no action buttons |
| Settings `/console/settings` | U2 | `PermissionModeForm`, connections incl. insights permission, caps progress |
| Product-file upload/approval `/console/projects/[projectId]/studio` | U3 | `ProductFileVersionPanel` |
| Buyer product page `/buy/[token]` | U6 | coming soon/pay/paying/payment success/delivery ready/failed states; `ReferralAttributionNote` |
| Referral entry `/go` | U6 | `ReferralEntryForm` incl. `[Continue without a code]` |
| Referral click-out `/go/[token]` | U6 | Backend click-out record only; no UI; never creates sale/payment/revenue |
| Daily 09:00 IST scheduler route/invocation (`/api/daily-cycle/tick`) | U9 (ingress/schedule/route) + U8 (execution logic) | Credential validation delegated to U2 Foundation; U2 PUBLIC_API exemption includes `/api/daily-cycle/tick`; no publish/offer activation |

## Implementation notes and constraints (all units)

- Single Next.js 15 monolith; TypeScript strict; existing ESLint/CI gates; `npm run ci` (typecheck, lint, no-live guard, coverage thresholds, build, console budget, e2e, console timing) stays green.
- Test-after posture: implement each applicable layer, write/run tests for important paths (approval boundary, publish, money path); 80% line/statement/function and 75% branch coverage floors; no live external calls in tests — stubs at existing runtime seams; existing tests stay green; Playwright + axe scans include `/go` and `/buy/[token]`.
- No paid ads, paid services, recurring fees, paid hosting, or app-store build; model spend within ₹10/day IST and ₹500 lifetime caps; no fabricated numbers or revenue; no secrets in logs/audit.
- Nothing public without individual owner approval (posts, offers, checkout activation, selling); webhooks authenticate by verified provider signature; scheduler ticks by dedicated scheduler credential; owner console writes by owner session + same-origin.
- Operations (u9) existing backup/readiness behavior is preserved; U9 only adds scheduler ingress/operational integration for the 09:00 IST run.
