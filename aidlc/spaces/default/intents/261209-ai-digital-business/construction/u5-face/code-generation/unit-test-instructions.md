# Unit Test Instructions — u5-face

Test-after. This unit computes nothing, so its tests are about **what it shows and what it must not**.

## How to run this unit's tests

```
npx vitest run tests/face
npx vitest run tests/api/run-from-dashboard.test.ts tests/api/export.test.ts
npx playwright test tests/e2e/dashboard.spec.ts tests/e2e/dashboard-empty.spec.ts
```

## What must be tested

### The four reads

| Case | Expectation |
|---|---|
| a normal load | four reads, each once, one view model |
| the fold fails | the page reports a failure; it does not render zeros |
| an embed is slow | the first four blocks still render |

### Reading order

| Case | Expectation |
|---|---|
| the DOM | money is the first `h2`; then reach, waiting, today |
| every number | has a visible label beside it |
| clicks | the definition line is present whenever the number is |

### The empty and dead states

| Case | Expectation |
|---|---|
| a fresh install | zeros and one sentence pointing at the queue |
| the database unreachable | one banner, no numbers |

### The export

| Case | Expectation |
|---|---|
| a year of seeded data | every table present; nothing summarised |
| secrets | the file contains no token, key or secret name; a planted token-shaped string is not in it |
| the buyer's data | the provider reference is there; no card-shaped string |
| storage | nothing is written server-side |

### Run now

| Case | Expectation |
|---|---|
| while paused | the button is disabled and the sentence names why |
| pressed | one run, one sentence back in the run's own words |
| without a session | 401, no run |

### The budget

| Case | Expectation |
|---|---|
| throttled load | usable within 3 s |
| the bundle | no charting package in the client chunk |

## Expected coverage targets

80% of lines, measured by Build and Test on the full suite.

## Not tested, and why

The numbers themselves — u1's fold already proves them. This unit is tested for **reading**, not arithmetic.
