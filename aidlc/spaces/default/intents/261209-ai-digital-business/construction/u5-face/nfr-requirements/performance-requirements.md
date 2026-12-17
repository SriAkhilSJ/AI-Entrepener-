# Performance Requirements — u5-face

**Sources:** `../functional-design/functional-spec.md` §2–§6, `../functional-design/frontend-components.md`.

## Traceability IDs

| Inception NFR | This unit's requirement IDs |
|---|---|
| NFR1.1 | S51–S54 in `security-requirements.md` |
| NFR2.1 | RL1–RL3 |
| NFR3.1 | PF1–PF6 |
| NFR3.2 | PF7 |
| NFR3.3 | TM1 |
| NFR4.1 | O1–O3 |
| NFR5.1 | Y1–Y4 |
| NFR6.1 | CO1–CO2 |
| NFR7.1 | D1–D2 |

## The dashboard

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| PF1 | The dashboard is usable on a phone over mobile data | 3 s | Lighthouse mobile, throttled, in CI |
| PF2 | Server render, first byte | under 400 ms at 5,000 facts | seeded benchmark |
| PF3 | The four reads (fold, snapshots, count, today) | under 250 ms total | benchmark with seeded data |
| PF4 | No provider call happens before the page is sent | 0 calls on the request path | recorded-client test |
| PF5 | The embedded screens do not block the page | the dashboard renders its first four blocks even if an embed is slow | test with a slow embed |
| PF6 | The export of a year of data | under 5 s, streamed | seeded benchmark |

## Charts and numbers

| ID | Requirement | Check |
|---|---|---|
| PF7 | No chart library ships to the browser | bundle check: no charting package in the client chunk |
| PF8 | A number and its label are text, never an image | DOM assertion in e2e |

## Rate limits

| ID | Requirement | Check |
|---|---|---|
| TM1 | The dashboard refreshes reach at most once an hour | two loads inside an hour trigger one refresh |

## Observability

| ID | Requirement | Check |
|---|---|---|
| O1 | Every block shows a real value or an honest empty state | e2e on a fresh install |
| O2 | A failed read shows one banner, never a stale number dressed as fresh | fault-injection test |
| O3 | The "Run now" result is one sentence, in the same words as the run's own record | e2e |

## Accessibility

| ID | Requirement | Check |
|---|---|---|
| Y1 | WCAG 2.1 AA on the dashboard and Settings | axe scan in CI |
| Y2 | Money is the first `h2`; headings are in reading order | DOM assertion |
| Y3 | Every number has a visible label | DOM assertion |
| Y4 | State is text, never colour alone | visual audit + DOM |

## Cost

| ID | Requirement | Check |
|---|---|---|
| CO1 | No new service, no new bill | the stack table |
| CO2 | No client-side telemetry | bundle check |

## Retention

| ID | Requirement | Check |
|---|---|---|
| D1 | The export contains every record the app made, unbounded by date | export test over a year of seeded data |
| D2 | The export is generated on demand and never stored server-side | test: no file written |

## Reliability

| ID | Requirement | Check |
|---|---|---|
| RL1 | A dead database shows one banner and no numbers | fault-injection |
| RL2 | A fresh install shows zeros with one sentence | e2e |
| RL3 | Two dashboards loading at once never block each other | concurrent load test |
