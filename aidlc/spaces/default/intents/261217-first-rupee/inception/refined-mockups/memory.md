<!-- INVARIANT: examples are single-line HTML comments so a fresh template parses to total=0 (MEMORY_EMPTY). Do NOT un-comment or split across lines. t100 guards this. -->
> This file is kept up to date automatically while the stage runs.

## Interpretations
<!-- example: 2026-05-29T10:14:32Z — chose REST over GraphQL; the consuming team only needs CRUD, revisit if subscriptions land -->
- 2026-12-18T07:56:00Z — Owner confirmed Q1–Q6 all A: refined mockups cover the project-scoped /console/** owner screens plus /signin, /buy/[token] and the new /go code-entry page; existing console and legacy token sets/primitives are reused with no new component library; WCAG 2.1 AA applies to all console screens and both buyer pages with Playwright + axe checks (no external audit in v1).

## Deviations
<!-- example: 2026-05-29T10:14:32Z — skipped the optional caching layer the stage prose suggested; the dataset is small enough that it adds risk -->

## Tradeoffs
<!-- example: 2026-05-29T10:14:32Z — picked TDD over BDD this run; the team is unit-first and the domain is well-understood -->
- 2026-12-18T07:56:00Z — Kept the two existing design token sets (console charcoal/crimson vs legacy dark/green) rather than unifying buyer pages under console tokens, per owner Q2 A and to avoid an unrequested visual redesign.

## Open questions
<!-- example: 2026-05-29T10:14:32Z — confirm the retention window with compliance before the next stage hardens the schema -->
