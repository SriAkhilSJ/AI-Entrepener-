# Performance Design — U2 Runtime

Derived from `nfr-requirements/performance-requirements.md`, `scalability-requirements.md` and `functional-design/functional-spec.md`.

## NFR3.1 — Job status

- `job(projectId, status, createdAt)` index; the status read is one row by id, no join. The run route answers from the row it just wrote.

## NFR3.2/3.3 — reserve and settle

- Reserve is **one statement pair inside one transaction**: `UPDATE cap_state SET reserved = reserved + $ WHERE … AND spent + reserved + $ <= limit RETURNING …` on the portfolio row and the project-day row. A zero-row return means `CAP_REACHED`; the transaction rolls back.
- Settle takes `SELECT … FOR UPDATE` on the reservation, returns an existing `Settlement` if there is one, then updates the two cap rows by `capRowId` and inserts the `Settlement` in the same transaction. A second settle returns the stored record — no second booking.
- Both stay ≤ 100 ms because they touch at most three rows by primary key.

## NFR3.4 — Reconciliation

- A cursor over `operation(state, dispatched_at)`; batches of 100; each batch is one transaction. A 1,000-operation backlog settles in a handful of transactions, not a loop of round trips.

## NFR3.5 — Media

- Upload streams to storage; the row is written after the object exists. Read is one storage get plus one row check.

## NFR3.6 — Provider budgets

- One timeout per capability from a constant table, applied to the HTTP client; the retry count is capped at 2 with jitter, and every retry reuses the same `operationRef`.

## What would break the budget

A reserve that reads caps and then writes in two statements would open a race and a slower path; it is deliberately one conditional update per row inside one transaction.
