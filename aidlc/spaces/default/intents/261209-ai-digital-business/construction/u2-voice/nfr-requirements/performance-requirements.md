# Performance Requirements — u2-voice

Applies to the Instagram unit only, in service of `inception/requirements-analysis/requirements.md` (NFR3 performance, NFR2 reliability), the design in `functional-design/functional-spec.md`, and `functional-design/rules.md` (BR1.1–BR5.3). Numbers are budgets, not aspirations: a build that misses one is a defect.

## Traceability IDs

| Inception NFR | This unit's requirement IDs |
|---|---|
| NFR1.1 (no secret leaks) | S17–S30 in `security-requirements.md` |
| NFR2.1 (a failed action leaves nothing broken) | RL1–RL4 |
| NFR3.1 (the publish path) | PF1–PF5 |
| NFR3.2 (the read path) | PF6, PF6b–PF9 |
| NFR3.3 (rate limits) | TM1–TM4 |
| NFR4.1 (observability) | O1–O3 |
| NFR5.1 (accessibility) | Y1–Y3 |
| NFR6.1 (no recurring cost) | CO1–CO4 |
| NFR7.1 (retention) | D1–D3 |

## Publish path

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| PF1 | An approved item reaches the platform after its time | within 5 minutes (one tick) | clock test with a seeded approval; the promise in BR2.5 |
| PF2 | The platform call itself (container + publish, or one reply) | **20 s per call**, so 40 s for a two-call post | handler test with a hung client |
| PF3 | This unit's own work around one publish, excluding the platform | under 150 ms | micro-benchmark on the handler with a stub client |
| PF4 | Image reachability check before the call | 3 s timeout, redirects refused | handler test with a black-holed host and with a redirecting one |
| PF5 | A publish never blocks the tick's later passes | one item cannot exceed **45 s** (two calls plus the image check) | clock test measuring tick duration with a hung platform |

## Read path

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| PF6 | One read invocation completes | under 30 s for 20 posts | seeded benchmark against a stub client |
| PF6b | A dashboard-triggered read never delays the page | the read is detached: the page renders from stored facts and the refresh happens after it is sent (NFR3's 3 s budget is untouched) | e2e: dashboard response under 3 s with a 30 s stub read |
| PF7 | Comments are read at most | once an hour (the tick's `read` call) | clock test: two ticks in one hour produce one comment read |
| PF8 | Reach is read per post | 6-hourly for 48 h, then daily | cursor test over a simulated 72 h |
| PF9 | Reads are capped per invocation | 20 posts, newest first; the rest next hour | benchmark with 40 posts |

## Rate limits and platform behaviour

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| TM1 | A `429` never advances a cursor and never looks like "no comments" | cursor unchanged, retried next hour | stub client returning 429 twice |
| TM2 | One platform call per attempt, ever | exactly 1 | idempotence test: two calls with the same `attemptId` produce one |
| TM3 | The app makes no platform call outside a tick, a run start, a dashboard load, a Connect verification, or the connection check | 0 calls in an idle session; at most 1 connection check a day | recorded-client test over 10 idle minutes, then one connection check |
| TM4 | A slow platform does not stack up calls | at most one in-flight publish | test with two ticks overlapping |

## Cost policy

| ID | Requirement | Check |
|---|---|---|
| CO1 | No paid service, no recurring charge added by this unit | the stack table: Instagram Graph API (free), the existing R2 and Postgres |
| CO2 | Image hosting stays inside the free tier | public bucket holds post images only, each under **2 MB** and 1080×1350, projected under 1 GB/year at 3 posts a day | storage size assertion per render, monthly bucket total |
| CO3 | Platform calls per day are bounded | at most 288 reads + 20 publishes + 1 connection check per day; recorded in the capacity table |
| CO4 | No paid AI image generation in version one | images are rendered from templates by code, not generated per post |

## Heartbeat and connection visibility

| ID | Requirement | Check |
|---|---|---|
| HB1 | A connection that stops working is visible in the app within one tick | the banner appears on the first failed call or the first expired check |
| HB2 | The owner never has to read a platform log to know the state | every state change writes a `ConnectionCheck` and one activity line |
| HB3 | A publish path that stops happening is visible | if items are due and no successful platform call has happened for 6 hours, one banner says so |

## Data retention

| ID | Requirement | Check |
|---|---|---|
| D1 | Every Publication and ConnectionCheck is kept forever | query the oldest row after a year of seeded data |
| D2 | A disconnected token is destroyed, not retained | disconnect test asserts the ciphertext column is empty |
| D3 | Platform ids and comment ids are kept, because they are the only link to the platform's own record | export test |

## Accessibility

| ID | Requirement | Check |
|---|---|---|
| Y1 | The connection screen meets WCAG 2.1 AA | zero `axe` violations at WCAG 2.1 AA, a complete keyboard pass with visible focus, and one screen-reader run that reads the state, the handle and the expiry in order | the CI `axe` scan plus the manual checklist |
| Y2 | The connection state is conveyed as text | visual audit; no colour-only state |
| Y3 | The token field is labelled, masked, and showable | form audit |

## Observability

| ID | Requirement | Check |
|---|---|---|
| O1 | Every platform action appends exactly one activity line naming the item | seeded run, count lines |
| O2 | Every failure the owner sees is one plain sentence naming what failed and what to do | review of every error string |
| O3 | No token, no bearer header, no URL carrying one ever reaches a log or an activity line | the redaction test, plus a grep of a full run's logs |

## Reliability

| ID | Requirement | Check |
|---|---|---|
| RL1 | A crash between the platform call and the result leaves a resolvable row | kill the process mid-call; BR2.6 closes it within one tick |
| RL2 | A repeated result changes nothing | duplicate-report test |
| RL3 | An unknown outcome is never retried and never re-timed | state test after an unknown |
| RL4 | The queue, activity and settings screens still load while the platform is down | e2e with the platform stub returning 503 |
