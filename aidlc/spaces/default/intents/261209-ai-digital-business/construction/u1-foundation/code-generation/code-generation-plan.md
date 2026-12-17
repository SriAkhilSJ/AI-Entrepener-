# Code Generation Plan — u1-foundation

## Summary

- Builds: projects and tenancy, the owner session, encrypted secrets, the immutable audit, project lifecycle, the Instagram connection record, the recovery mechanism, and the `npm run ops -- status` checkpoint interface.
- Touches: `src/foundation/{db,tenancy,project,session,secret,audit,recovery,auth}`, `src/app/api/{auth,projects}`, `scripts/ops.mjs`, `tests/{db,tenancy,project,session,secret,audit,recovery,api}`, `drizzle/`, and the environment schema.
- Tests: about 55 tests — schema constraints, tenancy isolation (AT32), the composed `Project` shape, lifecycle transitions, argon2id and rate limiting, session expiry and revocation, secret round trip and the leak test, snapshot round trip and checksum refusal, and the routes' session and scope guards.
- **No screens, no queue, no rules, no money.** Those belong to U2, U4, U7 and U8 under the approved nine-unit design; the files that exist for them are left untouched and are not part of this plan.

## Testing Contract

```json
{
  "version": 1,
  "methodology": "test-after",
  "source": "team",
  "ordering": "Implement each part, then write and run its tests for the important paths before the change is merged.",
  "scope": "mvp",
  "test_strategy": "standard",
  "project_type": "brownfield",
  "applicable_notes": [
    {
      "layer": "org",
      "text": "We treat tests as a first-class deliverable in every Bolt. The specific\nmethodology (TDD, BDD, ATDD, or classic test-after) is affirmed at\npractices-discovery and recorded in `team.md` under this heading with explicit\n`Methodology` and `Ordering` fields; Code Generation resolves those fields\nindependently from coverage, tooling, and scope notes.\n\nWhen no posture has been affirmed, our default per scope is:\n- **Methodology**: test-after\n- **Ordering**: implement each applicable testable layer, then write and run\n  that layer's tests.\n- `mvp`, `enterprise`, `feature`, `infra` add an 80% line-coverage\n  floor and CI execution before merge.\n- `bugfix`, `security-patch` add a targeted regression for the specific\n  bug/vulnerability and require the existing suite to remain green.\n- `express` uses the Minimal strategy: requirement-driven unit tests (one per\n  requirement, with a happy-path floor per component); existing tests remain\n  green.\n- `poc`, `refactor`, `workshop`, `classic` add no extra new-test floor and require the\n  existing suite to remain green.\n\nThe active `Test Strategy` still applies in every scope and determines test\nvolume/types. Scope floors are additive; they never reduce or replace the\nselected strategy.\n\nBuild and Test verifies defined coverage floors and affirmed quality targets;\nthey may not be weakened to make a step pass.\n\nAffirm a stricter posture in `team.md` if the team commits to one."
    },
    {
      "layer": "team",
      "text": "- **Methodology**: test-after\n- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.\n- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.\n- Existing tests must stay green when a change lands.\n- Live external calls are never made in tests: the model, Instagram and payment clients all have a stub seam."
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
    "runner_step": "Verify the existing test runner/configuration and record the exact unit-scoped command.",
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
      "Verify the existing test runner/configuration and record the exact unit-scoped command.",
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
  "input_sha256": "sha256:c3562b9501a0ec83d0f01f726c8042b49ee27c47d4334c88fa02ea1be028b99d",
  "contract_sha256": "sha256:419b2b9517eb0590962e075ba7f5ff5dc70de099f4c34f5615d4724d84efb709"
}
```

## What this plan will not touch

`.gitignore`, `AGENTS.md`, `opencode.json`, `.opencode/plugin/aidlc-opencode-adapter.ts`, everything under `aidlc/`, and the retired decomposition's modules — `src/foundation/{queue,rules,clock,voice,mind,shop,face}`, `src/ui/*`, `src/app/{queue,activity,settings,setup}` — were in the project before this work or belong to another unit under the approved design. The build reads them and does not edit or delete them. `package.json`, `tsconfig.json` and `drizzle.config.ts` already exist and are reused, not recreated.

---

## Step 1 — Project structure and production configuration

- [x] `src/foundation/db/env.ts` — zod schema for the required variables; refuses to boot when one is missing
- [x] `src/foundation/db/client.ts` — pool with a 5 s statement timeout and a `transaction(fn)` helper
- [x] `src/foundation/db/indexes.ts` — the indexes named in `performance-design.md`
- [x] reuse `src/shared/logger.ts`, `src/shared/errors.ts`, `src/shared/schemas.ts`; extend the error taxonomy with `MissingProjectScope`, `SecretMissing`, `AccountAlreadyBound`, `SnapshotCorrupt`
- [x] `.env.example` — every variable the app reads, names only

## Step 2 — Bootstrap the test runner and record the exact unit-scoped command

- [x] reuse `vitest.config.ts` and `tests/setup.ts`
- [x] `src/db/seed-u1.ts` — one owner, three projects, one audit entry per project, one connection; refuses to run when `NODE_ENV=production`
- [x] `unit-test-instructions.md` — the exact commands, scoped to this unit's files
- [x] record the unit command: `npx vitest run tests/db tests/tenancy tests/project tests/session tests/secret tests/audit tests/recovery tests/ops tests/api`
- [x] verify it fails loudly on an empty suite before the first test is written

## Step 3 — Data model / database behavior — implement

- [x] `src/foundation/db/schema.ts` — `project`, `project_settings`, `lifecycle_state`, `session`, `secret`, `instagram_connection`, `activity_entry`
- [x] constraints: unique `instagram_connection(providerAccountId)`, unique `secret(projectId, kind)`, unique `project_settings(projectId)`, `activity_entry` has no update or delete grant for the app role
- [x] `drizzle/0001_u1_foundation.sql` — an additive migration, no destructive statement

## Step 4 — Data model / database behavior — write and run its tests

- [x] `tests/db/u1-schema.test.ts` — tables exist; a duplicate account binding is refused; updating or deleting an audit entry is refused

## Step 5 — Repository / data access — implement

- [x] `src/foundation/db/tenancy.ts` — `scope(projectId)` returns the only query builder that injects the filter; a missing scope throws `MissingProjectScope`
- [x] `src/foundation/project/repo.ts` — `get`, `list`, `create`, `updateSettings`, `setLifecycle`; `get` and `list` compose `lifecycle` and `lifecycleReason`
- [x] `src/foundation/session/store.ts` — `issue`, `verify`, `slide`, `revoke`
- [x] `src/foundation/audit/writer.ts` — insert-only
- [x] `src/foundation/audit/unit-of-work.ts` — mutation and audit in one transaction

## Step 6 — Repository / data access — write and run its tests

- [x] `tests/tenancy/isolation.test.ts` — every repository method returns nothing across a project boundary (AT32)
- [x] `tests/project/repo.test.ts` — the composed C1 shape, create defaults, settings upsert
- [x] `tests/audit/writer.test.ts` — one entry per mutation; a failed audit append leaves neither row

## Step 7 — Business logic — implement

- [x] `src/foundation/project/lifecycle.ts` — the transition table from `functional-spec.md` W4, as data
- [x] `src/foundation/auth/session.ts` — sliding 30-day expiry, immediate revocation
- [x] `src/foundation/auth/rate-limit.ts` — five attempts a minute per address
- [x] `src/foundation/auth/guard.ts` — `requireOwner`
- [x] `src/foundation/secret/crypto-box.ts` — AES-256-GCM with a key version; a `SecretValue` whose `toJSON` and `toString` throw
- [x] `src/foundation/secret/store.ts` — `get`, `put`, `delete`; `SecretMissing` names the kind and the Settings row
- [x] `src/foundation/connection/store.ts` — one account per project; `ACCOUNT_ALREADY_BOUND`
- [x] `src/foundation/recovery/snapshot.ts` — streamed export with a checksum, transactional import

## Step 8 — Business logic — write and run its tests

- [x] `tests/project/lifecycle.test.ts` — every allowed move, every refused move, `Error` recoverable, pause keeps every record
- [x] `tests/session/session.test.ts` — expiry, revocation, rate limit
- [x] `tests/secret/crypto.test.ts` — round trip, rotation, and the leak test: a `SecretValue` cannot be serialised or logged
- [x] `tests/secret/store.test.ts` — `SecretMissing` names the kind
- [x] `tests/recovery/snapshot.test.ts` — a round trip restores identity; a bad checksum applies nothing

## Step 9 — API / endpoint — implement

- [x] `src/app/api/auth/route.ts` — sign in, sign out
- [x] `src/app/api/projects/route.ts` — list and create
- [x] `src/app/api/projects/[id]/lifecycle/route.ts` — pause, resume, error
- [x] `src/app/api/projects/[id]/settings/route.ts` — settings patch
- [x] `src/app/api/projects/[id]/secrets/route.ts` — put and delete; never returns a value
- [x] `src/app/api/projects/[id]/audit/route.ts` — keyset page
- [x] `src/middleware.ts` — session read and origin check on POST

## Step 10 — API / endpoint — write and run its tests

- [x] `tests/api/u1-routes.test.ts` — no session is refused before any read; a project the session does not own is `NotFound`; a secret never appears in a response; validation rejects unknown fields

## Step 11 — Checkpoint interface — implement

- [x] `scripts/ops.mjs` and `npm run ops` — prints each project with its lifecycle, its connection state and the last 20 audit entries; read-only; refuses without a database

## Step 12 — Checkpoint interface — write and run its tests

- [x] `tests/ops/status.test.ts` — prints the seeded project and its audit, prints no secret, refuses without a database

## Step 13 — Environment/build configuration

- [x] `npm run ci` unchanged; confirm the 80% floor is measured on the full suite, not on this unit's subset
- [x] `.env.example` carries every new variable, names only

## Step 14 — Documentation and traceability

- [x] `traceability.json` — each acceptance criterion and requirement to the file that satisfies it
- [x] `README.md` — how to run `ops`, how to export and restore a snapshot, in plain language
- [x] Note anything built that no upstream artifact asked for

---

## Deliberately left out

The queue, the rules, content production, publishing, money, learning and every screen belong to U2, U4, U5, U6, U7 and U8. This unit ships the tenancy root you can sign into, create a project in, pause, read the audit for and restore — nothing public, nothing billable.

## Definition of done

`npm run ci` green with the 80% floor on the full suite; `npm run ops -- status` shows the seeded project and its audit; a snapshot round trip restores every record; and no secret can be found in any log, error or response.
