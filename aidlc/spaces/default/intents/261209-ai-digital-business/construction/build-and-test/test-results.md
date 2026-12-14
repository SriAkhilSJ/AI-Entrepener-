# Test Results — the assembled project

Evidence from the authorised verification command, run by the engine at the last unit checkpoint (2026-12-11T22:47:16Z → 22:55:41Z, exit 0). This is the whole project, assembled, not a unit in isolation.

## The command

```
npm run ci
```
→ `typecheck` → `lint` → `test:shop:no-live` (the live-provider guard) → `test:coverage` → `build` → `test:e2e`

## Result

| Step | Result |
|---|---|
| type check | clean |
| lint | clean, 0 errors, 0 warnings |
| live-provider guard | 21 tests passed — a live call is refused without the flag |
| unit + integration | **833 tests, 71 files, all passing** |
| coverage | statements **92.32%**, lines **92.32%**, functions **92.00%**, branches **77.41%** — floors 80/80/80/75 |
| build | compiled; 26 routes; `/` at 109 kB first load, no chart chunk |
| e2e | **57 tests, all passing**, 3.9 minutes |

## Coverage per unit

| Unit | Tests | Lines (its own module) |
|---|---|---|
| u1 foundation | 292 | 93.45% (queue), 94.6% (clock), 94.0% (facts) |
| u2 voice | 147 | 88.3% (voice), 93.1% (platform) |
| u3 mind | 174 | 91.9% (mind), 96.2% (model) |
| u4 shop | 147 | 90.4% (shop), 92.9% (provider) |
| u5 face | 54 | **99.56%** (face) |
| shared, db, auth | 19 | 95.8% (shared), 93.3% (db), 92.6% (auth) |

## The tests that carry the product's promises

| Promise | Test that proves it |
|---|---|
| nothing publishes without approval | `tests/voice/publish.test.ts` (not connected, text changed, hashtags outside, no image, no buy link — each Sent nothing) |
| one attempt, one post | `tests/voice/idempotence.test.ts` (six cases, including a second delivery of the same attempt) |
| a paid customer never loses their file | `tests/shop/webhook.test.ts` (finding 1), `tests/shop/money.test.ts` (fact retries) |
| only a confirmed payment is money | `tests/shop/webhook.test.ts` (finding 2: `payment.failed`, `payment.authorized` write nothing) |
| the AI cannot resume itself | `tests/mind/stopLoss.test.ts` (four weeks → pause; no resume path) |
| no source, no claim | `tests/mind/sources.test.ts` (allowlist, redirect, private IP, a link inside a comment) |
| the dashboard computes nothing | `tests/face/dashboard.test.ts` (four reads; no arithmetic) |
| the export carries no secret | `tests/face/export.test.ts` (a planted ciphertext is absent; seven tables named as excluded) |

## What is **not** covered by an automated test, and why

| Gap | Why | What covers it instead |
|---|---|---|
| a live Instagram post | it would post from CI and burn the owner's rate limit | u2's six-step manual checklist, run once with the real token |
| a live payment | real money in a test is unacceptable | u4's five-step manual gate in the provider's test mode |
| a live model call | it spends the owner's money on every push | a recorded stub with the real response shapes |
| the R2 path against real R2 | no credential in CI | the store is exercised through a stubbed `fetch`; SigV4 is asserted as a pure function |
| the `pg` branch of the database client | it needs a Postgres server | PGlite runs the same SQL; Build and Test does not fake it |

These are the honest limits of a build that must not spend money or post publicly. Each has a manual step, written down, rather than a green tick that means nothing.
