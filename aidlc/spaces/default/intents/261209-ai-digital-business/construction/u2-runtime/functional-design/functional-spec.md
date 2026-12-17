# Functional Specification — U2 Runtime

Source of truth for workflows and state machines. `entities.md` owns the data shape and `rules.md` the decision logic; the ER diagram and the rules table here are derived.

Stories implemented here: **US2.1** (money and caps on the portfolio), **US5.1** (the run and its jobs), **US6.1** (search as a provider), **US7.1** (generation and media), **US10.1** (media for a listing), **US11.1** (money facts), **US15.1** (quality independent of cost).

## Workflows

### W1 — Run a job

1. A caller enqueues a `Job` with `projectId` and kind; status `queued`.
2. A worker claims it only if `queued` or its lease expired (BR2.1) and sets `leasedUntil`.
3. The job runs; progress is readable; the status becomes `succeeded`, `failed` or `timed_out`.
4. On a retryable failure with attempts left, it returns to `queued` with jitter; otherwise it is closed (BR2.2).

### W2 — Call a provider (the money gate)

1. The caller (U3/U4/U5/U6/U7) asks `ProviderHub` for a capability with `operationRef`, `qualityTarget` and `costCeilingMinor`.
2. The hub selects the provider (W7) and computes the estimate.
3. The hub computes `expiresAt` from the capability window (BR2.10) and calls `Ledger.reserve`.
4. `CAP_REACHED` stops here and the owner is offered the three choices (W6).
5. Before dispatch the hub sets the provider's own hard limit from the reservation (max tokens/seconds/images). A provider that cannot be bounded is refused with `COST_CEILING_NOT_SUPPORTED`.
6. The hub writes the `Operation` row (`dispatched`) **before** the network call.
7. On return the hub calls `Ledger.settle` with the actual; the response records provider, model, quality evidence, actual cost and usage (BR2.13).
8. On a failure that provably never reached the provider (the connection never opened) or a provider-confirmed non-charge, the hub calls `release`; it is idempotent on `operationRef`. Anything else is settled or opened as a money exception — a timeout is never released on assumption.

### W3 — Overage

1. `settle` receives an actual above the reservation.
2. The full actual is booked (BR2.6); `OVERAGE` is written; above 1.5× `HARD_LIMIT_BREACH` is written too.
3. The project moves to `Waiting for Approval` with `lifecycleReason = "provider overage"`.
4. New reservations for that project return `OVERAGE_UNACKNOWLEDGED` until the owner acknowledges in the console.

### W4 — Unreadable cost and reconciliation

**One eligibility rule:** an operation is revisable when `now > dispatchedAt + capabilityTimeout × (maxAttempts + 1) + 10 minutes`, or when it is `released` and less than 24 hours old. That same constant is used by the sweep, the reliability design and the tests — a call still inside its own window is never closed early.

1. The sweep takes `dispatched` operations past that rule, and released ones inside the 24-hour window.
2. It reads the provider usage record: present → settle (a correction if the operation was released); provider confirms no charge → it stays released; unreadable → open `MoneyException`, place an `OpsHold` against both caps, and block new reservations for the project (BR2.8).
3. A released operation that turns out to have been charged is re-opened and settled with `correctsRelease = true` — the release was wrong, and the books follow the provider, not the earlier assumption. **`settle` is callable at any time for a reservation with no Settlement** (a provider callback, an owner resolution, or reconciliation); detection sweeps are a convenience, not the only entry point, so a charge confirmed after any window is still booked.
4. An open exception blocks new reservations for the project until `resolveMoneyException(exceptionId, actualMinor, note)`, which settles the actual and releases the hold.

### W5 — Cap reached

1. `reserve` returns `CAP_REACHED` with the cap name and the remainder.
2. The owner chooses: **wait**, **authorize one over-cap operation** (one named `operationRef`, audited `OVER_CAP_AUTHORIZED`, not reusable), or **raise the cap** (audited `CAP_RAISED`).
3. Nothing else unblocks the project; the default limit moves only on an explicit raise.

### W6 — Media

1. `put(projectId, kind, bytes, meta)` writes under `projects/<projectId>/<kind>/<mediaId>` and records the object.
2. `get` refuses another project's media with `NotFound` (BR2.14).
3. `deliveryLink` creates a `DeliveryGrant` with 7 days / 5 downloads; both are enforced on every read.

### W7 — Provider selection

1. Read `ProviderConfig` for the capability: the task→capability map and the ordered providers.
2. Read the last `QualityEvaluation` per provider.
3. Walk the configured order and keep every provider whose score equals the best available score — never a lower one. Among those equals, take the cheapest that fits `costCeilingMinor` (BR2.12).
4. Cold start follows the order; a tie keeps it. A downgrade requires a `quality_override` approval; without it the hub returns `QUALITY_OVERRIDE_REQUIRED`.
5. If the best available provider's estimated cost exceeds the ceiling the caller set, the hub returns `QUALITY_BELOW_TARGET` rather than silently choosing a cheaper, lower-scoring provider — quality is not traded for budget without the owner.

## State machines

### Job

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running : claim
  running --> succeeded : finish
  running --> failed : permanent error
  running --> timed_out : timeout
  running --> queued : retryable, attempts left
  queued --> cancelled : owner cancels
  running --> queued : lease expired
  running --> cancelled : owner cancels
  failed --> [*]
  succeeded --> [*]
  timed_out --> [*]
  cancelled --> [*]
```

### Reservation

```mermaid
stateDiagram-v2
  [*] --> reserved
  reserved --> settled : settle (any time, even after expiry)
  reserved --> released : provider confirms no charge
  reserved --> expired : window passes
  expired --> settled : late settle books the actual
  expired --> reserved : renewal re-applies the hold (guards passed, new window)
  released --> settled : provider later confirms a charge (correction)
```

### Operation

```mermaid
stateDiagram-v2
  [*] --> dispatched
  dispatched --> settled : usage read
  dispatched --> released : provider confirms no charge
  dispatched --> exception : usage unreadable
  released --> settled : provider later confirms a charge
  released --> exception : released, then usage unreadable
  exception --> settled : owner resolves with the actual
```

## Derived ER diagram

```mermaid
erDiagram
  Job ||--o{ Operation : performs
  Operation ||--o| Reservation : holds
  Reservation ||--o| Settlement : records
  Reservation }o--|| CapState : draws_two_rows
  Operation ||--o| OverCapAuthorization : may_use
  MoneyException ||--|| OpsHold : holds
  OpsHold }o--|| CapState : draws_two_rows
  Reservation ||--o| Overage : may_record
  MediaObject ||--o{ DeliveryGrant : grants
```

## Derived rules summary

| Rule | Outcome |
|---|---|
| BR2.1 | one worker per job |
| BR2.2 | three attempts, no retry on permanent errors |
| BR2.3 | no provider call without a reservation |
| BR2.4 | both caps move atomically |
| BR2.5 | reserve is idempotent |
| BR2.6 | every actual booked |
| BR2.7 | overage pauses and audits |
| BR2.8 | unreadable cost is an exception |
| BR2.9 | expiry returns, never blocks |
| BR2.10 | the window covers the worst case |
| BR2.11 | over-cap is one named operation |
| BR2.12 | quality first, no silent downgrade |
| BR2.13 | provider recorded every time |
| BR2.14 | media project-scoped, links expire |
| BR2.15 | one reservation per project/operationRef, even under a race |

## Edge cases

- Two concurrent reserves that together exceed the cap: the second gets `CAP_REACHED`; the first keeps its reservation.
- Two concurrent reserves for **one** `operationRef`: one inserts, the other reads the same row (BR2.15).
- A settle after a release: it is a **correction**, not a refusal — a Settlement with `correctsRelease = true` is written, the spend is booked, and the release history stays (BR2.6).
- A provider that returns no usage: the operation becomes a money exception with an OpsHold, never a zero.
- A video call retrying twice: each retry reuses the same `operationRef` and the same reservation window.
- A delivery link at exactly 5 downloads: the sixth read is refused and says so; the conditional increment is the lock.
- A quality score older than 30 days: treated as unknown, so the provider falls back to its configured position.
