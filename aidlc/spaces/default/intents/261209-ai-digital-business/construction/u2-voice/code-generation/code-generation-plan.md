# Code Generation Plan — u2-voice

## Summary

- Builds: the Instagram connection, the publish handler, the read handler, and the connection screen.
- Touches: `src/foundation/voice/`, `src/app/connection/`, `src/app/api/connection/`, `tests/voice/`, and one migration.
- Tests: about 70 — body and hashtag guards, idempotence, every failure path with a stub, the token round-trip, SSRF, and the screen.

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

`.gitignore`, `AGENTS.md`, `opencode.json`, `.opencode/plugin/aidlc-opencode-adapter.ts` belong to the owner. u1's queue, state machine, guardrails and clock are used, not modified — if this build needs a change there, it is raised as a change to u1 rather than made quietly.

---

## Step 1 — Structure and configuration

- [x] `src/foundation/voice/` directory with the five modules from `nfr-design/logical-components.md`
- [x] `.env.example` gains `TOKEN_ENCRYPTION_KEY`, `R2_PUBLIC_BASE_URL`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_BUCKET`
- [x] `src/shared/env.ts` gains a boot check: a missing `TOKEN_ENCRYPTION_KEY` stops the app with one sentence

## Step 2 — Test runner for this unit

- [x] Confirm the existing `vitest.config.ts` covers `tests/voice/**`
- [x] `tests/voice/platform/stub.ts` — a recorded `fetch` stub with fixtures for ok, 401, 403, 429, 500, timeout, and a redirect
- [x] Record the exact unit-scoped commands in `unit-test-instructions.md`

## Step 3 — Data model

- [x] `src/db/schema.ts` gains `AccountLink`, `Publication`, `ConnectionCheck` exactly as `functional-design/entities.md` defines them, with `attemptId` unique and the index on `Publication.state`
- [x] `drizzle/0001_voice.sql` — additive migration only

## Step 4 — Data model tests

- [x] `tests/voice/schema.test.ts` — the unique `attemptId`, the nullable token pair, the state vocabulary

## Step 5 — Repository layer

- [x] `src/foundation/voice/store.ts` — read and write `AccountLink`, `Publication`, `ConnectionCheck`; no business logic

## Step 6 — Repository tests

- [x] `tests/voice/store.test.ts` — cursors round-trip, a pending publication is findable, disconnect clears both token columns

## Step 7 — Business logic

- [x] `src/foundation/voice/platform/credentials.ts` — AES-256-GCM encrypt/decrypt, verify a token, the only decrypt
- [x] `src/foundation/voice/platform/client.ts` — `fetch` with 20 s timeout, redirects refused, error mapping to our sentences
- [x] `src/foundation/voice/platform/shapes.ts` — zod shapes for request and response
- [x] `src/foundation/voice/publish.ts` — body and hashtag guard, image check, idempotence, one call, C2 report
- [x] `src/foundation/voice/read.ts` — reconcile pending publications first, then comments and reach by cursor
- [x] `src/foundation/voice/connection.ts` — connect, re-authorise, disconnect, the three words
- [x] `src/foundation/voice/registration.ts` — registers `publish` and `read`, nothing else

## Step 8 — Business logic tests

- [x] `tests/voice/publish.test.ts` — success, platform refusal, unreachable, no answer, body drift, hashtags outside the body, image 404
- [x] `tests/voice/idempotence.test.ts` — two calls, one platform call; a duplicate report changes nothing
- [x] `tests/voice/read.test.ts` — cursors, 429 leaves them untouched, 20-post cap, reconcile closes a stranded publication
- [x] `tests/voice/connection.test.ts` — three words, expiry, disconnect destroys the token
- [x] `tests/voice/ssrf.test.ts` — localhost, private IP, redirect all refused
- [x] `tests/security/no-secrets.test.ts` — a planted token never reaches a log line

## Step 9 — API routes

- [x] `src/app/api/connection/route.ts` — `GET`, `POST`, `DELETE`, owner session, 5/min limit
- [x] `src/app/queue/page.tsx` and `queue-board.tsx` gain "Post it now" for a held item and "Did it post?" for an unknown one
- [x] `src/app/settings/page.tsx` gains the model block's neighbour: nothing; the connection lives on its own screen

## Step 10 — API tests

- [x] `tests/api/connection.test.ts` — 401 without a session, a token never returned, verification failure stores nothing
- [x] `tests/api/queue-actions.test.ts` — "post it now" re-times a held item; "did it post?" resolves an unknown one

## Step 11 — Frontend

- [x] `src/app/connection/page.tsx` — state card, token form, disconnect, history
- [x] The site-wide banner for `needs_reauthorisation`

## Step 12 — Frontend tests

- [x] `tests/e2e/connection.spec.ts` — renders, keyboard order, axe WCAG 2.1 AA
- [x] `tests/e2e/disconnected.spec.ts` — the queue still loads while disconnected

## Step 13 — Build configuration

- [x] `.github/workflows/ci.yml` gains the stub suites and a guard that fails if a test constructs a live client
- [x] Confirm `npm run ci` stays green and the coverage floor holds on the full suite

## Step 14 — Documentation and traceability

- [x] `traceability.json` — every AC to a file and a test
- [x] `README.md` gains the connection section: what to paste, when to refresh, what the three words mean
- [x] Note anything built that no upstream artifact asked for

---

## Deliberately left out

Drafting captions and replies (u3), rendering product covers (u4), the dashboard (u5). This unit publishes what it is handed and reads what the platform says.
