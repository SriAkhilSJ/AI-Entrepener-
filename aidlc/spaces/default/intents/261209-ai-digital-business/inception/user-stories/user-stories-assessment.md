# User Stories Assessment

## Priority and order

| Milestone | Stories | Focus |
|---|---|---|
| 1 | US1, US17, US18 | Foundation, projects, security |
| 2 | US4, US5, US13, US15 | Business Brain, runtime, autonomy, quality |
| 3 | US6, US12 | Research and learning |
| 4 | US7, US3 | Content production and approvals |
| 5 | US8, US9 | Instagram and DM operations |
| 6 | US10, US11 | Monetization and finances |
| 7 | US2, US14, US16, US19 | Portfolio, privacy, operations, accessibility |

All 19 stories are **Must** for v1. None is a nice-to-have: each traces to an FR and an acceptance test. The order is a dependency sequence, not a feature downgrade.

## INVEST check

- **Independent:** each story delivers value on its own; US4 depends on US1, US7 on US6, but each can be built and tested after its predecessor.
- **Negotiable:** the UI and provider details are open; the acceptance criteria are not.
- **Valuable:** every story maps to an FR the owner confirmed.
- **Estimable:** the acceptance criteria are concrete Given/When/Then.
- **Small:** each is one vertical slice, not a layer.
- **Testable:** every story cites AT IDs.

## Risks

1. **US3 is the spine.** Approval versioning and the cross-project queue must be right before content breadth. A bug here publishes something unapproved.
2. **US5 concurrency.** The reservation must be atomic; a race defeats the cap.
3. **US8 platform limits.** Instagram permissions and the 24-hour window are external; the design must degrade visibly.
4. **US10 idempotency.** A replayed webhook must never create a second sale.
5. **US15 provider independence.** If providers are not behind interfaces, quality-first becomes a rewrite.

## Walking skeleton

The first slice is US1 → US3 → US8: create a project, approve one item, publish it, record the result. That proves the spine end to end before the ten agents and the content studio are built.

## Notes

- The quality-first principle (FR3.5–3.7, FR8.5–8.7) is a cross-cutting story (US15) and an acceptance test (AT35–AT37), not a separate feature.
- **Cap rule:** at a limit, new billable operations pause. The owner can wait, authorize one specific over-cap operation, or explicitly raise the cap. A one-operation authorization does not change the default or unblock other operations.
- The two builders are represented in US19 and the team practices; the product keeps one owner account.
- US17–US19 were added from the product-lead review; they make existing requirements implementable and do not expand scope.
