# Unit Test Instructions — u1-loop-skeleton

## Test framework

Vitest 3.2.7 with PGlite in-process Postgres (see tests/setup.ts). Node environment, single fork. Coverage via v8 provider with 80% lines/statements/functions and 75% branches thresholds (project-wide floor, measured on the full suite by Build and Test).

## How to run THIS UNIT's tests

From the workspace root:

    npx vitest run tests/skeleton

(If the fixture file is co-located as tests/fixtures/skeleton.test.ts; otherwise adjust the path to the actual test file paths created by this Unit.)

## Expected coverage targets

- U1 introduces no new production source files, so the 80% line-coverage floor is measured on the existing src/ tree by Build and Test on the full suite. U1's own tests contribute to that floor but do not gate it on the Unit-scoped run.
- U1's tests must pass (exit code 0) on the Unit-scoped command above.
- When the Unit-scoped command exits non-zero only on the project-wide coverage threshold (with every selected test passing), record that with this Unit's test results; it is not a failed test.

## Mocking/stubbing guidance

- All external seams are stubbed: model provider (returns canned draft/self-evaluation), Instagram (returns canned publish result + insights), Razorpay (returns canned checkout/payment confirmation), scheduler (returns canned daily-run outcome). No live external calls (INSTAGRAM_LIVE, RAZORPAY_LIVE, live model flags must remain unset).
- Use the existing runtime seam pattern (src/foundation/*/runtime.ts) and the fake clients already present in tests/commerce/helpers.ts (makeFakePaymentClient, makeFakeMediaStore) and tests/content helpers where applicable.
- Stub seams return deterministic success and failure outcomes so both happy-path and failure-stub assertions are reproducible.
- Database access uses PGlite via tests/setup.ts (openTestDb/freshDb/closeTestDb); reset with resetU1 from tests/fixtures/u1.ts.

## Test data management

- Use NOW (fixed 2026-12-10T09:00:00Z) from tests/fixtures/u1.ts for all timestamps.
- Use resetU1(db) to clean the seven u1 tables between tests.
- Integration scenario fixtures (SkeletonIntegrationScenario, SkeletonRunRecord) are in-memory only and are not persisted or imported by later units.