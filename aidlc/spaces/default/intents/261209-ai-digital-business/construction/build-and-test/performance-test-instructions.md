# Performance Test Instructions

The budgets were chosen so a phone on mobile data can use this. These are the checks that prove it, and where they run.

## 1. What is measured, and by what

| Budget | Number | Measured by |
|---|---|---|
| dashboard usable on a phone | 3 s | `tests/e2e/dashboard.spec.ts` — throttled to Fast 3G, the **money figure** must be in the DOM before the clock stops |
| buy page loads | 2 s | `tests/e2e/buy.spec.ts` |
| a publish happens within | 5 minutes of its time | `tests/clock/tick.test.ts` with a seeded approval |
| one model call | 45 s timeout | `tests/mind/run.test.ts` with a hanging stub |
| a whole run | 3 min typical, 50 min hard stop | `tests/mind/run.test.ts` |
| one read pass | 30 s for 20 posts | `tests/voice/read.test.ts` |
| the Sales screen | 2 s for 500 sales | `tests/face/dashboard.test.ts` at 500 seeded rows |
| the tick's maintenance | 2 s at 10 queue items | `tests/clock/tick.test.ts` |

## 2. How to run them all

```
npx vitest run tests/clock/tick.test.ts tests/mind/run.test.ts tests/voice/read.test.ts
npx playwright test tests/e2e/dashboard.spec.ts tests/e2e/buy.spec.ts
```

The first command is the timing of the machinery; the second is the timing a person feels.

## 3. What is not measured here, and why

| Not measured | Why | Where it would be |
|---|---|---|
| the real Instagram API's latency | it is their system; we bound it at 20 s and report a failure | the manual checklist, step 3 |
| the real provider's checkout latency | ditto, bound at 10 s | the manual checklist, step 4 |
| throughput under many users | version one has one user | never, until there are two |

## 4. The regression guard

The e2e timing test and the bundle guard (`tests/face/bundle.test.ts`, no chart library) run in CI on every push. A performance regression that makes the dashboard heavy fails the build rather than being discovered on a phone.

## 5. What to do if the dashboard misses its budget

1. Check the bundle guard first: a new client component is the usual cause.
2. Check whether a read grew: the four reads are individually bounded in `performance-design.md`.
3. Do not raise the budget. The number exists because a phone on mobile data is the target, not a laptop.
