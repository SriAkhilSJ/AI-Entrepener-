# Unit Test Instructions — u2-voice

Test-after, per the Testing Contract. The publish path is the risky one: a test that cannot fail there is worse than no test, because it lies about the one thing that can post twice.

## Stack

| Tool | For |
|---|---|
| Vitest | unit and integration against PGlite |
| `tests/voice/platform/stub.ts` | a recorded `fetch`; **no live call, ever** |
| Playwright + axe | the connection screen |

## How to run this unit's tests

From the workspace root, exactly as written:

```
npx vitest run tests/voice
npx vitest run tests/api/connection.test.ts tests/api/queue-actions.test.ts
npx vitest run tests/security/no-secrets.test.ts
npx playwright test tests/e2e/connection.spec.ts tests/e2e/disconnected.spec.ts
```

## What must be tested

### The publish boundary

| Case | Expectation |
|---|---|
| success | one platform call, `posted`, platform id recorded, one activity line |
| platform refuses (403) | held, one sentence, no retry |
| unreachable | held, "waiting for the Instagram connection", no retry on a timer |
| no answer (timeout after the request) | unknown, the owner is asked; nothing is retried |
| body differs from the approved text | nothing sent, held with "the text changed after approval" |
| hashtags outside the approved body | nothing sent, held with "the hashtags weren't part of what you approved" |
| image 404 | nothing sent, held with "the image isn't reachable" |
| listing whose caption lacks its buy link | nothing sent, held |

### Idempotence — the test that matters most

| Case | Expectation |
|---|---|
| the same `attemptId` twice | exactly one platform call; the second returns the stored outcome |
| a duplicate C2 report | `changed: false`, one activity line |

### Reads

| Case | Expectation |
|---|---|
| first read | all comments, cursor set |
| second read | only newer comments |
| 429 | cursors unchanged, retried next hour, never "no comments" |
| 25 posts due | 20 read, 5 next hour |
| stranded publication | closed as unknown on the next read pass (BR2.6) |
| owner confirmed "it posted" | reach skipped for that post |

### The token

| Case | Expectation |
|---|---|
| encrypt then decrypt | same value; stored text does not contain it |
| wrong key | decryption fails, state becomes needs re-authorisation |
| disconnect | both columns empty |
| a token in a response body | the log line contains the marker, not the token |
| token in a URL | the client throws before any call |

### Connect and the screen

| Case | Expectation |
|---|---|
| paste a good token | state connected, handle shown |
| paste a refused token | nothing stored, the platform's sentence shown |
| expired token | needs re-authorisation, banner raised |
| no session on any verb | 401 |
| the screen | renders, keyboard order, axe clean at WCAG 2.1 AA |
| disconnected | queue, activity and settings still load |

## Expected coverage targets

The `mvp` floor is **80% of lines, measured by Build and Test on the full suite**. The publish path, idempotence and the token round-trip are tested to every branch, because a missed branch there is a double post or a leaked credential.

## What is not tested, and why

The real platform — never called from a test. Image rendering — u4. Drafting quality — u3 and the owner's approval.
