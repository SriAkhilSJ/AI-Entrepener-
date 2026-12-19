# Functional Design — Questions (u1-loop-skeleton)

## Sources

- [units] `inception/units-generation/unit-of-work.md` (U1 `u1-loop-skeleton`)
- [story-map] `inception/units-generation/unit-of-work-story-map.md` (US1.4)
- [requirements] `inception/requirements-analysis/requirements.md` (FR1–FR9, NFR1–NFR7)
- [components] `inception/domain-design/components.md`
- [contracts] `inception/contract-design/contract-summary.md`

## Q1. [Architect] What business logic/workflows should the skeleton unit implement?

- A. Integration contracts/wiring only: exercise one minimal happy path (setup gate → offer acceptance → one content draft → self-evaluation → owner approval → publish with referral code → metrics → paid transaction/evidence path) through existing components, with external seams (model provider, Instagram, Razorpay, scheduler) stubbed in tests; no duplicate domain implementations owned by U2–U9.
- B. Implement full production-grade logic for the whole first-rupee loop in this Unit.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Integration contracts/wiring only: exercise one minimal happy path (setup gate → offer acceptance → one content draft → self-evaluation → owner approval → publish with referral code → metrics → paid transaction/evidence path) through existing components, with external seams (model provider, Instagram, Razorpay, scheduler) stubbed in tests; no duplicate domain implementations owned by U2–U9. (2026-12-18T14:30:00Z)

## Q2. [Architect] What domain models/entities should this Unit introduce?

- A. No new persistent entities beyond existing components; reuse existing entities/contracts (Project, OwnerSession, AuditEntry, SetupState read model via U2, Offer via U3, ContentProposal via U4, Publication via U5, PaymentRecord/DeliveryGrant/FirstRupeeEvidence via U6, DailyRunRecord via U8); introduce only in-memory integration fixtures/contract test harness and a skeleton run record if needed.
- B. Add a dedicated skeleton entity/table for this Unit.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. No new persistent entities beyond existing components; reuse existing entities/contracts (Project, OwnerSession, AuditEntry, SetupState read model via U2, Offer via U3, ContentProposal via U4, Publication via U5, PaymentRecord/DeliveryGrant/FirstRupeeEvidence via U6, DailyRunRecord via U8); introduce only in-memory integration fixtures/contract test harness and a skeleton run record if needed. (2026-12-18T14:30:00Z)

## Q3. [Architect] What business rules/constraints apply to the skeleton?

- A. Reuse existing rules R1–R7 and quality checks through U4's evaluator; fail closed on missing setup/permission/cap/offer state; permission modes only internal; caps ₹10/day IST and ₹500 lifetime; no fabrication of metrics/revenue; no new rules introduced in this Unit.
- B. Add skeleton-specific business rules.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing rules R1–R7 and quality checks through U4's evaluator; fail closed on missing setup/permission/cap/offer state; permission modes only internal; caps ₹10/day IST and ₹500 lifetime; no fabrication of metrics/revenue; no new rules introduced in this Unit. (2026-12-18T14:30:00Z)

## Q4. [Architect] How should data flow/transformations be handled in the skeleton?

- A. Use existing typed module/service calls and shared contracts from U2–U9 with stubbed external seams; no new DTOs beyond smoke-level integration fixtures; shared integration fixtures are internal to U1 and are not imported by later Units.
- B. Introduce new DTOs/mappings for the skeleton.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Use existing typed module/service calls and shared contracts from U2–U9 with stubbed external seams; no new DTOs beyond smoke-level integration fixtures; shared integration fixtures are internal to U1 and are not imported by later Units. (2026-12-18T14:30:00Z)

## Q5. [Architect] What integration points with other units or external systems should be exercised?

- A. Existing u1–u9 service boundaries via typed module calls; stubbed external integrations (Instagram, Razorpay, model provider, scheduler); no new network boundary/broker.
- B. New internal REST endpoints or message broker.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Existing u1–u9 service boundaries via typed module calls; stubbed external integrations (Instagram, Razorpay, model provider, scheduler); no new network boundary/broker. (2026-12-18T14:30:00Z)

## Q6. [Architect] What error handling and edge cases should the skeleton cover?

- A. Fail closed on missing setup/permission/cap/offer state; plain-language errors; stubbed external seams return deterministic success/failure; no silent failures; no live external calls.
- B. Lenient defaults that proceed on missing state.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Fail closed on missing setup/permission/cap/offer state; plain-language errors; stubbed external seams return deterministic success/failure; no silent failures; no live external calls. (2026-12-18T14:30:00Z)

## Q7. [Architect] What frontend components should this Unit produce?

- A. None — U1 owns integration contracts/wiring and fixtures/contract tests only; screens and UI components are owned by U2–U7 per refined mockups; no frontend-components.md for U1.
- B. Minimal placeholder UI for the skeleton path.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. None — U1 owns integration contracts/wiring and fixtures/contract tests only; screens and UI components are owned by U2–U7 per refined mockups; no frontend-components.md for U1. (2026-12-18T14:30:00Z)

## Q8. [Architect] What business scenarios should be covered?

- A. One minimal happy path plus failure/edge stubs (missing setup, permission blocked, cap reached, publish failure, invalid referral code, payment pending/failed, delivery failed) using stubbed external seams; no production-grade depth.
- B. Full happy/unhappy path and concurrency coverage.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. One minimal happy path plus failure/edge stubs (missing setup, permission blocked, cap reached, publish failure, invalid referral code, payment pending/failed, delivery failed) using stubbed external seams; no production-grade depth. (2026-12-18T14:30:00Z)

## Consolidated Summary Confirmation

- Q1–Q8 all A (with clarifications): integration contracts/wiring only; no new persistent entities; reuse existing rules R1–R7; existing typed module/service calls and shared contracts with stubbed external seams; no new network boundary/broker; fail closed on missing setup/permission/cap/offer state; no frontend-components.md for U1; one minimal happy path plus failure/edge stubs.
- Clarifications applied: use contract-shaped integration fixtures only (no new DTOs, production dependencies or dependency edges; U1 fixtures must not be imported by later Units); exercise existing boundaries through typed contract tests and in-memory adapters with all external integrations stubbed; no new network boundaries or broker.

- Looks correct
- Request changes

[Answer]: Looks correct