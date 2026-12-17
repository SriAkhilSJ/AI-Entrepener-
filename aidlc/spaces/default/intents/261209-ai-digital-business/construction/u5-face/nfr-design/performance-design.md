# Performance Design — u5-face

**Sources:** `../functional-design/functional-spec.md` §2–§6, `nfr-requirements/performance-requirements.md`.

## Traceability IDs

| Inception NFR | Where this design answers it |
|---|---|
| NFR1.1 | `security-design.md` |
| NFR2.1 | §4 (an empty or dead install still renders honestly) |
| NFR3.1 | §1 (one pass, four reads) |
| NFR3.2 | §2 (the embed rule) |
| NFR3.3 | §3 (one refresh an hour) |
| NFR4.1 | §5 |
| NFR5.1 | §2 (text-first) |
| NFR6.1 | §6 |
| NFR7.1 | §6 |

## 1. One pass, four reads

| Read | Source | Bound |
|---|---|---|
| the fold (week, lifetime, sales, refunded) | u1's `moneySummary` | 50 ms, indexed by `at` |
| reach, seven days | u1's snapshots | 80 ms, indexed by `capturedAt` |
| waiting | u1's `waitingCount` | 10 ms, partial index |
| today's activity | u1's chronicle for the IST day | 60 ms, indexed by `at` |

They run **in parallel** with `Promise.all`, then render once. No read depends on another's result, so there is no waterfall.

## 2. The embed rule, and why it keeps the budget

The Weekly read and the Sales screen are imported **components with their own small loaders**. They are rendered inside the same response, but each is wrapped in its own `Suspense` boundary with a static skeleton. That gives two properties:

- a slow embed cannot delay the first four blocks;
- the dashboard's own numbers are already on screen while a heavier block streams in.

**Text-first:** every figure is a string in the DOM. No chart library ships (PF7), which keeps the client bundle at what u1 already had.

## 3. Freshness: after, never before

If reach is more than an hour old, the page schedules a refresh **after** the response is sent. The owner sees the last snapshot — labelled with its time — and the next load sees the new one. The 3-second budget outranks one minute of freshness.

## 4. An empty or dead install

| Case | What renders |
|---|---|
| fresh install, no facts | zeros with one sentence: "nothing has happened yet — approve something in the queue" |
| database unreachable | one banner, and **no numbers at all** rather than stale ones dressed as current |
| the fold empty but facts present | zeros and a sentence pointing at the queue, because that is the truth |

## 5. What is measured

| Signal | Field |
|---|---|
| dashboard load | server render ms, first byte ms |
| export | records, bytes, ms |
| run now | trigger, outcome word, ms |

## 6. Export cost, and no new cost

The export streams: one query per table, written as it is read, so a year of data never sits in memory at once. Nothing is stored server-side, so there is no new storage and no new bill. The dashboard adds no service at all.
