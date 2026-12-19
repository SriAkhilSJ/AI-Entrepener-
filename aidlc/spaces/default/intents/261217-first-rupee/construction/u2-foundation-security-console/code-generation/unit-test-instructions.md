# Unit Test Instructions — u2-foundation-security-console

## Test framework

Vitest 3.2.7 with PGlite in-process Postgres (see tests/setup.ts). Node environment, single fork. Coverage via v8 provider with 80% lines/statements/functions and 75% branches thresholds (project-wide floor, measured on the full suite by Build and Test).

## How to run THIS UNIT's tests

From the workspace root:

    npx vitest run tests/foundation tests/runtime tests/console tests/middleware

## Expected coverage targets

- U2 tests contribute to the 80% line-coverage floor measured on the full suite by Build and Test.
- U2's tests must pass (exit code 0) on the Unit-scoped command above.
- When the Unit-scoped command exits non-zero only on the project-wide coverage threshold (with every selected test passing), record that with this Unit's test results; it is not a failed test.

## Mocking/stubbing guidance

- No live external calls (INSTAGRAM_LIVE, RAZORPAY_LIVE, live model flags must remain unset).
- Database access uses PGlite via tests/setup.ts (openTestDb/freshDb/closeTestDb).
- Use resetU1 from tests/fixtures/u1.ts to clean u1 tables; U2 adds permission-mode, pause-state, and spend-reservation tables.

## Test data management

- Use NOW (fixed 2026-12-10T09:00:00Z) from tests/fixtures/u1.ts for all timestamps.
- U2 tests cover: permission-mode enforcement (4 modes, request lifecycle, grant consumption, 24h expiry, 30-day window), token deletion (immediate, permanent, idempotent), middleware exemption (machine routes without Origin, owner console writes protected), cap/pause fail-closed (unreadable → paused, no spend), setup gate (four steps, blocking), console accessibility (WCAG 2.1 AA, 44×44, keyboard, contrast), schema validation (new tables), INV-U2-1 boundary (Allow Automatically cannot authorize public/customer-facing or money-related actions without individual owner approval across all 4 modes).