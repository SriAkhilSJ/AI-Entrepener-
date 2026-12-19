# Functional Design — Functional Specification (u1-loop-skeleton)

## Sources

- [unit] `inception/units-generation/unit-of-work.md` (U1 `u1-loop-skeleton`)
- [story-map] `inception/units-generation/unit-of-work-story-map.md` (U1 → US1.4)
- [stories] `inception/user-stories/stories.md` (US1.4 AC1.4.1–AC1.4.4)
- [requirements] `inception/requirements-analysis/requirements.md` (FR1.4, FR1.5, FR4.3, FR8.1, FR8.2)
- [components] `inception/domain-design/components.md`
- [contracts] `inception/contract-design/contract-summary.md`
- [questions] `construction/u1-loop-skeleton/functional-design/functional-design-questions.md` (Q1–Q8 all A, summary confirmed)

## Scope

This Unit is the **walking-skeleton integrated slice**: integration contracts/wiring across existing components only, with stubbed external integrations (model provider, Instagram, Razorpay, scheduler) and U1-internal fixtures/contract tests. It does not duplicate the domain implementations owned by U2–U9 and does not claim the production-grade loop is complete. No new persistent entities and no new UI components are introduced; screens and UI components are owned by U2–U7 per refined mockups.

## Minimal happy path (one pass through the loop)

1. Owner signs in to the single owner account and lands on Queue (`/console/approvals`); no sign-up/second-account path exists (AC1.1.6).
2. First-run owner sees the ordered four-step setup checklist on Queue (AC1.4.1) and the setup gate blocks content generation/publish/payment until setup, permissions/caps save and offer acceptance are complete (BR1.1, BR1.2, AC1.4.2–AC1.4.3).
3. Owner completes setup steps (Instagram professional account, Meta app with Instagram Login + content publishing permission, model API key, Razorpay) and saves permission mode + caps in Settings; offer is accepted on Research & Offer (AC1.4.1–AC1.4.3, FR1.4).
4. One content draft is created (stubbed model seam) and self-evaluated against R1–R7 and quality checks (fail closed; refused drafts do not enter the Queue) (FR3.2).
5. Owner approves the proposal bound to its exact version/hash in the Queue (FR4.1, FR4.2).
6. System publishes the approved item via the Instagram publish seam (stubbed) with the per-post referral code carried in creative/caption; publish uses stable idempotency key and reconciles uncertain outcomes before retry (FR5.1, FR5.2, US5.1, US5.3).
7. Metrics are collected for the published post (stubbed) and shown as "not yet measured" when unavailable, never 0 (FR5.2, US5.2).
8. A buyer visits `/go`, enters the referral code (or continues without a code with unattributed result), proceeds to `/buy/[token]`, pays via Razorpay (stubbed), payment webhook records a verified paid transaction (not a completed sale) and delivery grant is issued for the approved product version (FR6.1–FR6.3, US5.3, US6.1–US6.3).
9. Owner confirms stranger/loop evidence inside the 30-day window; FirstRupeeEvidence verified sale requires payment + delivery + valid attribution + owner confirmation (FR6.4, US6.4).
10. Single suggestion slot shows one evidence-based suggestion with evidence/source metrics/reasoning/expected outcome; Accept/Skip closes the slot for the rest of the 30-day window; 30-day verdict reuses the same slot (FR7.1, FR7.2, US7.1, US7.2).
11. Playbook records the decision and evidence (FR7.3, US7.3).
12. Daily 09:00 IST run preflights integrations/permissions/caps (fail closed on unreadable cap/pause state), collects insights for loop-published posts, evaluates suggestion/verdict and checks drafting limits; never publishes or activates an offer (FR9.1, US9.1).
13. All external seams (model, Instagram, Razorpay, scheduler) are stubbed in tests; no live external calls; caps enforced in integer paise with IST daily reset and ₹500 lifetime cap.

## Failure/edge stubs covered (minimal)

- Missing setup/permissions/caps/offer accepted → Queue hides proposals; live publish/checkout/payment refused with missing prerequisite shown (BR1.1, BR1.2).
- Permission blocked (No Permission) → internal action refused; public action still requires individual owner approval (BR1.3).
- Cap reached/unreadable → treated as paused; no model spend or external action (BR1.4).
- Publish failure (limit expired/API error) → plain reason + retry path; item stays unpublished; stable idempotency key; reconcile uncertain outcome before retry.
- Invalid/expired referral code on `/go` → clear error, attributed checkout prevented, correction allowed; missing/continue-without-code → unattributed, not counted.
- Payment pending/failed/cancelled → nothing recorded as paid; refund/chargeback invalidates success evidence.
- Delivery pending/failed → pending not recorded; failed buyer message + Retry; owner alert on Published & Metrics.
- Missing metrics → "not yet measured", never 0; unknown spend → "unknown", never ₹0.

## State transitions (minimal)

- Proposal: `Pending` → (Approve) → `Approved` → (Publish) → `Publishing` → `Published` (or `Publish failed` → Retry → `Publishing`); `Pending`/`Rejected`/`Approved (not yet published)` → (Edit+Save) → self-evaluation → `Pending` (pass) or `Rejected` (fail, failed checks shown, editable); `Pending` → (Reject) → `Rejected` (optional reason).
- Offer: `Unpublished` → (Publish Offer & Activate Checkout, individual owner approval) → `Published` (checkout active only with approved file version); `Published` → (Unpublish Offer & Disable Checkout) → `Unpublished` (pay CTA removed, new purchases blocked).
- Delivery: payment verified (paid transaction only) → delivery pending → delivery recorded; delivery failed → Retry (confirm dialog) → recorded or failed.
- Referral: `/go` code entry valid → attribution token carried to Razorpay order/payment record → attributed sale; invalid/expired → error + correction; missing/continue-without-code → unattributed, not counted; `/go/[token]` click-out → redirect, click activity only, never sale/payment/revenue.

## Derived views

### Entity-relationship diagram

No new entities are introduced by U1; the skeleton exercises the existing entities owned by U2–U9 through contract-shaped in-memory fixtures. The ER diagram is therefore the existing component/entity ownership from `inception/domain-design/components.md` (Part B — Entity Ownership), with U1 contributing only integration fixtures that are not persisted and are not imported by later units.

### Rules summary

| ID | Category | Applies to | Source |
|---|---|---|---|
| BR1.1 | policy | SetupState, Console, ContentStudio | FR1.4 / AC1.4.1–AC1.4.3 |
| BR1.2 | authorization | InstagramChannel, Commerce, Console | FR1.4 / AC1.4.2–AC1.4.3 |
| BR1.3 | authorization | Foundation, ContentStudio, InstagramChannel, Commerce, Learning, DailyCycleOrchestrator | FR4.3 / US4.2 |
| BR1.4 | constraint | Runtime, DailyCycleOrchestrator, InstagramChannel, ContentStudio, Learning | FR8.1 / FR8.2 / NFR2 / AC5.4.4–AC5.4.6 / AC8.1.5 / AC8.2.1 |

### Traceability

Upstream IDs for this Unit (from `unit-of-work-story-map.md` row U1 → US1.4): `AC1.4.1`, `AC1.4.2`, `AC1.4.3`, `AC1.4.4`. Each maps to one or more BR IDs in `rules.md` (see `traceability.json`). No frontend-components.md is produced for this Unit (Q7 A). No new business rules beyond the approved requirements are introduced; U1's integration fixtures are covered under `functional-spec.md` via the `reverse` array if needed.