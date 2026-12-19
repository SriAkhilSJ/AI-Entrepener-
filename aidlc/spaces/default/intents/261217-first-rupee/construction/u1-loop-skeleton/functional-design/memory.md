<!-- INVARIANT: examples are single-line HTML comments so a fresh template parses to total=0 (MEMORY_EMPTY). Do NOT un-comment or split across lines. t100 guards this. -->
> This file is kept up to date automatically while the stage runs.

## Interpretations
<!-- example: 2026-05-29T10:14:32Z — chose REST over GraphQL; the consuming team only needs CRUD, revisit if subscriptions land -->
- 2026-12-18T14:30:00Z — Owner answered Q1–Q8 all A (with clarifications): U1 remains integration contracts/wiring only, with contract-shaped in-memory fixtures and contract tests, reusing existing rules/entities/contracts, no new persistent entities or UI, one minimal happy path plus failure/edge stubs through existing boundaries with all external seams stubbed.

## Deviations
<!-- example: 2026-05-29T10:14:32Z — skipped the optional caching layer the stage prose suggested; the dataset is small enough that it adds risk -->

## Tradeoffs
<!-- example: 2026-05-29T10:14:32Z — picked TDD over BDD this run; the team is unit-first and the domain is well-understood -->
- 2026-12-18T14:30:00Z — Kept entities.md empty (no new persistent entities) and rules.md focused on the four setup/permission/cap/fail-closed boundaries U1 exercises, with reverse[] entries for BR1.3 and BR1.4 because their owning rules live in U2–U9.

## Open questions
<!-- example: 2026-05-29T10:14:32Z — confirm the retention window with compliance before the next stage hardens the schema -->
