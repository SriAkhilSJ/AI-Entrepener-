# Unit Test Instructions — u3-mind

Test-after, per the Testing Contract. The model is always a stub: no test spends money.

## How to run this unit's tests

From the workspace root, exactly as written:

```
npx vitest run tests/mind
npx vitest run tests/api/run.test.ts tests/api/plan-change.test.ts
npx playwright test tests/e2e/weekly.spec.ts tests/e2e/paused.spec.ts
```

## What must be tested

### The run

| Case | Expectation |
|---|---|
| paused | nothing starts, no model call, one activity line |
| daily cap already reached | refused before any call, one sentence naming the cap |
| lifetime cap at ₹499 | starts, stops after the first call, keeps what it queued, recorded |
| model returns nothing | state `nothing`, queue unchanged, one line |
| model returns 5 posts | 3 queued, 2 dropped, state `defect`, the sentence shown |
| model hangs | 45 s timeout, run `failed`, one sentence |
| the run passes 50 minutes | hard stop, `failed`, drafts already queued kept |
| two ticks overlap | one run |

### The drafts

| Case | Expectation |
|---|---|
| no caption / no hashtags / no image brief | dropped, counted |
| no reason | dropped, counted |
| a reply without its comment id | dropped |
| a listing without format and buyer benefit | dropped |
| an affiliate item without its payer | dropped |
| a prohibited area | dropped, one line naming the area |
| a claim with no source | dropped, the claim named |
| a source on a non-allowlisted host | dropped |
| a source that redirects | dropped |
| a source resolving to a private address | dropped |
| a link that came from a comment | never fetched |
| a good draft | queued with `imageRef`, reason and basis |

### The weekly read

| Case | Expectation |
|---|---|
| a normal week | sales first, one gate named, three numbers beside it |
| two gates equally weak | exactly one is named, deterministically (the earlier in the funnel) |
| no model sentence | the analysis is still produced with a plain assembled sentence |
| a change applied and sales fell | outcome `worse`, revert proposed |
| a change applied and clicks rose but sales fell | still `worse` |
| a re-run of the same week | updates, never duplicates |

### The stop-loss

| Case | Expectation |
|---|---|
| four weeks, no delivered sale | `pause()` called once, summary written |
| a week with a delivered sale | counter resets |
| a refunded sale | does not count as a sale |
| the same week analysed twice | counted once |
| the AI tries to resume | impossible — no such call exists in the module |
| the owner resumes from the screen | counter resets, next tick runs normally |

### The screen

| Case | Expectation |
|---|---|
| renders | sales block first, then the bottleneck |
| paused | the summary and exactly two choices |
| keyboard | choices in reading order |
| accessibility | axe clean at WCAG 2.1 AA |

## Expected coverage targets

80% of lines, measured by Build and Test on the full suite. The drop rules, the stop-loss and the budget are tested to every branch.

## Not tested, and why

The model's taste. That is the owner's approval, not a test. Real providers — never called in a test.
