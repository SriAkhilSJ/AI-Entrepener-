# Code Generation Plan — u5-face

## Summary

- Builds: the dashboard, the export, and the Run now button.
- Touches: `src/foundation/face/`, `src/app/page.tsx`, `src/app/settings/page.tsx`, `src/app/api/{run,export}/route.ts`, `tests/face/`.
- Tests: about 30 — the four reads, the reading order, the empty and dead states, the export's completeness and its secrets check, and the 3-second budget.

## Testing Contract

```json
{
  "version": 1,
  "methodology": "test-after",
  "source": "team",
  "ordering": "Implement each part, then write and run its tests for the important paths before the change is merged.",
  "scope": "mvp",
  "test_strategy": "standard",
  "project_type": "greenfield",
  "applicable_notes": [
    {
      "layer": "org",
      "text": "We treat tests as a first-class deliverable in every Bolt. The specific\nmethodology (TDD, BDD, ATDD, or classic test-after) is affirmed at\npractices-discovery and recorded in `team.md` under this heading with explicit\n`Methodology` and `Ordering` fields; Code Generation resolves those fields\nindependently from coverage, tooling, and scope notes.\n\nWhen no posture has been affirmed, our default per scope is:\n- **Methodology**: test-after\n- **Ordering**: implement each applicable testable layer, then write and run\n  that layer's tests.\n- `mvp`, `enterprise`, `feature`, `infra` add an 80% line-coverage\n  floor and CI execution before merge.\n- `bugfix`, `security-patch` add a targeted regression for the specific\n  bug/vulnerability and require the existing suite to remain green.\n- `express` uses the Minimal strategy: requirement-driven unit tests (one per\n  requirement, with a happy-path floor per component); existing tests remain\n  green.\n- `poc`, `refactor`, `workshop`, `classic` add no extra new-test floor and require the\n  existing suite to remain green.\n\nThe active `Test Strategy` still applies in every scope and determines test\nvolume/types. Scope floors are additive; they never reduce or replace the\nselected strategy.\n\nBuild and Test verifies defined coverage floors and affirmed quality targets;\nthey may not be weakened to make a step pass.\n\nAffirm a stricter posture in `team.md` if the team commits to one."
    },
    {
      "layer": "team",
      "text": "- **Methodology**: test-after\n- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.\n- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.\n- Existing tests must stay green when a change lands."
    }
  ],
  "obligations": {
    "strategy": "standard",
    "strategy_volume": [
      "Five to eight tests per component.",
      "Unit tests plus integration tests for key boundaries.",
      "Add E2E, performance, or security tests when requirements demand them."
    ],
    "scope_floor": [
      "Meet an 80% line-coverage floor.",
      "Run the selected tests in CI before merge."
    ],
    "combination_rule": "Apply every selected-strategy obligation and every scope-floor obligation; neither replaces the other, and a targeted scope regression may add the narrowest necessary test type beyond the strategy default."
  },
  "plan_profile": {
    "methodology": "test-after",
    "runner_step": "Bootstrap the minimal test runner/configuration and record the exact unit-scoped command.",
    "runner_ready_before_first_test": true,
    "testable_layers": [
      "Data model / database behavior",
      "Repository / data access",
      "Business logic",
      "API / endpoint",
      "Frontend behavior"
    ],
    "steps": [
      "Project structure and production configuration skeleton.",
      "Bootstrap the minimal test runner/configuration and record the exact unit-scoped command.",
      "Data model / database behavior - implement.",
      "Data model / database behavior - write and run its tests after implementation.",
      "Repository / data access - implement.",
      "Repository / data access - write and run its tests after implementation.",
      "Business logic - implement.",
      "Business logic - write and run its tests after implementation.",
      "API / endpoint - implement.",
      "API / endpoint - write and run its tests after implementation.",
      "Frontend behavior - implement.",
      "Frontend behavior - write and run its tests after implementation.",
      "Environment/build configuration.",
      "Documentation and traceability."
    ]
  },
  "input_sha256": "sha256:a7e6693a70f5e9e7b02e8a8422c387b929c36c970e15fdc457d03faf52e634db",
  "contract_sha256": "sha256:f6a78ccf58c826f8ac577c11cea89bf9042efaf56157ec0ec0e3607d585ed6a2"
}
```

## What this plan will not touch

The owner's four files, and any other unit's screens beyond importing them. No migration, no new environment variable.

---

## Step 1 — Structure

- [x] `src/foundation/face/{dashboard,export,format}.ts`

## Step 2 — Test runner

- [x] Confirm `vitest.config.ts` covers `tests/face/**`; record the exact commands in `unit-test-instructions.md`

## Step 3 — No data model

- [x] Nothing: this unit adds no table and no column. Recorded here so the step is visibly considered, not skipped.

## Step 4 — No data-model tests

- [x] Nothing: see Step 3.

## Step 5 — Repository layer

- [x] `dashboard.ts` reads u1's `moneySummary`, the seven-day snapshots, `waitingCount` and today's chronicle — four reads in parallel, one view model

## Step 6 — Repository tests

- [x] `tests/face/dashboard.test.ts` — the four reads happen once each; a failing read surfaces as a failure, never as zero

## Step 7 — Business logic

- [x] `format.ts` — ₹ from integer paise, IST dates, pluralisation
- [x] `export.ts` — the streamed export, field-allowlisted per table

## Step 8 — Business logic tests

- [x] `tests/face/format.test.ts` — paise, dates, plurals
- [x] `tests/face/export.test.ts` — every table present, no secret name or token-shaped string, unbounded by date, streamed not buffered

## Step 9 — API routes

- [x] `src/app/page.tsx` — the dashboard, in reading order, with the two Suspense embeddings
- [x] `src/app/settings/page.tsx` — the export action
- [x] `src/app/api/run/route.ts` — owner only, 1/min
- [x] `src/app/api/export/route.ts` — owner only, streamed

## Step 10 — API tests

- [x] `tests/api/run-from-dashboard.test.ts` — 401 without a session, one run, one sentence back
- [x] `tests/api/export.test.ts` — 401 without a session; the file is a download, not a stored object

## Step 11 — Frontend

- [x] The blocks: money, reach with the clicks definition, waiting, today
- [x] `RunNowButton` disabled while paused with its sentence

## Step 12 — Frontend tests

- [x] `tests/e2e/dashboard.spec.ts` — money first, headings in order, labels on every number, axe clean
- [x] `tests/e2e/dashboard-empty.spec.ts` — a fresh install shows zeros and one sentence

## Step 13 — Build configuration

- [x] The first-paint budget asserted on `/`; the bundle guard for no chart library
- [x] `npm run ci` green, coverage floor on the full suite

## Step 14 — Documentation and traceability

- [x] `traceability.json`, the README dashboard section, the "built beyond upstream" note

---

## Deliberately left out

Everything else. This unit adds no record.
