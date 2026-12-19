# Units Generation — Questions

## Sources

- [components] `inception/domain-design/components.md` (10 components, 32 entities, ADR-001–ADR-011)
- [decisions] `inception/domain-design/decisions.md`
- [requirements] `inception/requirements-analysis/requirements.md`
- [stories] `inception/user-stories/stories.md` (US1–US9, 31 stories)
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`
- [practices] `inception/practices-discovery/team-practices.md` (walking skeleton on; one Next.js app; free Render deploy; test-after)

## Q1. [Architect] What unit boundary strategy should the decomposition use?

- A. Domain-aligned feature units inside the existing Next.js deployable: group the domain-design component changes into cohesive capability units (each with its existing component code changes, new UI components from refined mockups, and tests), aligned to the u1–u9 ownership boundaries so no unit duplicates another's state
- B. One unit per domain component (10 units matching Foundation, Runtime, Brain, ContentStudio, InstagramChannel, Commerce, Learning, Console, Operations, DailyCycleOrchestrator)
- C. Layer-based units (database/schema, backend services, frontend UI, tests)
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Domain-aligned feature units inside the existing Next.js deployable: group domain-design component changes into cohesive capability units (each with its existing component code changes, new UI components from refined mockups, and tests), aligned to the u1–u9 ownership boundaries so no unit duplicates another's state (2026-12-18T09:06:00Z)

## Q2. [Architect] What unit granularity should be preferred at Standard depth?

- A. Medium vertical slices: roughly 7–9 units, each independently testable and buildable in a few days, each owning its acceptance criteria and tests
- B. Coarse-grained: 3–5 large units
- C. Fine-grained: 12+ small units
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Medium vertical slices: roughly 7–9 units, each independently testable and buildable in a few days, each owning its acceptance criteria and tests (2026-12-18T09:06:00Z)

## Q3. [Architect] How should dependencies between units be expressed?

- A. Cycle-free dependency DAG with a direct edge only where a unit's code or tests genuinely need another unit's code to build or pass; independent units may be built in parallel (topology only — economic sequencing is left to Delivery Planning)
- B. Strict linear chain of every unit in a fixed order
- C. No dependencies between units (all parallel)
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Cycle-free dependency DAG with a direct edge only where a unit's code or tests genuinely need another unit's code to build or pass; independent units may be built in parallel (topology only — economic sequencing is left to Delivery Planning) (2026-12-18T09:06:00Z)

## Q4. [Architect] How should units integrate with each other inside the system?

- A. Existing typed module/service function calls and shared transactional database/outbox boundaries between the existing u1–u9 modules — matching the current modular monolith; no new network boundary or message broker inside the app
- B. New internal REST endpoints between every pair of units
- C. New message broker/event bus between units
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Existing typed module/service function calls and shared transactional database/outbox boundaries between the existing u1–u9 modules — matching the current modular monolith; no new network boundary or message broker inside the app (2026-12-18T09:06:00Z)

## Q5. [Architect] What deployment model should the units target?

- A. Single shared Next.js 15 monolith deployable (existing Render free web service; Vercel previews only) — all units ship together in the one app; no new paid services, no separate worker/queue service
- B. Separate independently deployable services per unit
- C. Hybrid: monolith plus new separate worker services
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Single shared Next.js 15 monolith deployable (existing Render free web service; Vercel previews only) — all units ship together in the one app; no new paid services, no separate worker/queue service (2026-12-18T09:06:00Z)

## Q6. [Architect] With the walking skeleton enabled in team practices, what should the first dependency-resolved unit slice cover?

- A. A thin end-to-end loop skeleton slice: prove the core first-rupee loop wiring end-to-end through existing components (owner setup/permission gate, offer acceptance/publish gate, one content draft through self-evaluation and owner approval, publish via Instagram with referral code, record metrics + paid transaction/evidence path) with stubbed external seams in tests, before later units deepen each capability
- B. Foundation/security changes only (permissions, token deletion, middleware fix) as the first unit
- C. Commerce/payment changes only as the first unit
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. A thin end-to-end loop skeleton slice: prove the core first-rupee loop wiring end-to-end through existing components (owner setup/permission gate, offer acceptance/publish gate, one content draft through self-evaluation and owner approval, publish via Instagram with referral code, record metrics + paid transaction/evidence path) with stubbed external seams in tests, before later units deepen each capability (2026-12-18T09:06:00Z)

## Consolidated Summary Confirmation

- Boundary strategy (Q1): owner chose A — domain-aligned feature units inside the existing Next.js deployable, grouping domain-design component changes into cohesive capability units (code changes, new UI components, tests) aligned to u1–u9 ownership boundaries.
- Granularity (Q2): owner chose A — medium vertical slices, roughly 7–9 units, each independently testable and buildable in a few days, owning its acceptance criteria and tests.
- Dependencies (Q3): owner chose A — cycle-free dependency DAG with direct edges only where code/tests genuinely need another unit; independent units may be built in parallel (topology only; economic sequencing left to Delivery Planning).
- Integration points (Q4): owner chose A — existing typed module/service function calls and shared transactional DB/outbox boundaries between u1–u9 modules; no new network boundary or message broker inside the app.
- Deployment model (Q5): owner chose A — single shared Next.js 15 monolith deployable (Render free web service; Vercel previews only); all units ship together; no new paid services, no separate worker/queue service.
- First unit slice (Q6): owner chose A — thin end-to-end loop skeleton slice proving core first-rupee loop wiring through existing components (owner setup/permission gate, offer acceptance/publish gate, one content draft through self-evaluation and owner approval, publish via Instagram with referral code, record metrics + paid transaction/evidence path) with stubbed external seams in tests, before later units deepen each capability.

- Looks correct
- Request changes

[Answer]: Looks correct
