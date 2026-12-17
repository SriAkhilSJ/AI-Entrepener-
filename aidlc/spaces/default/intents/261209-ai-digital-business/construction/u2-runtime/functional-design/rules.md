# Business Rules — U2 Runtime

```yaml
rules:
  - id: BR2.1
    statement: A job is leased by one worker and its status is visible.
    category: policy
    applies_to: Job
    trigger: claim, progress, finish
    logic: IF a worker claims a queued job THEN set leasedUntil; an expired lease returns the job to queued; status is readable within 60 s of a request
    violation: a second worker cannot claim a leased job
    source: FR3.1

  - id: BR2.2
    statement: A job retries at most three times, with jitter, and never after a non-retryable error.
    category: policy
    applies_to: Job
    trigger: failure
    logic: IF the error is retryable AND attempt < 3 THEN requeue with jitter; ELSE mark failed or timed_out
    violation: no fourth attempt is made
    source: FR3.2

  - id: BR2.3
    statement: No billable provider call happens without a reservation.
    category: authorization
    applies_to: ProviderHub, Operation
    trigger: before any provider dispatch
    logic: IF there is no live reservation for the operationRef THEN refuse with RESERVATION_REQUIRED; the hub is the only caller of reserve
    violation: no provider call is made
    source: FR3.3

  - id: BR2.4
    statement: A reservation is atomic across both caps.
    category: constraint
    applies_to: CapState, Reservation
    trigger: reserve
    logic: IF the portfolio lifetime remainder and the project daily remainder both cover the estimate THEN increment both reserved totals in one transaction; ELSE return CAP_REACHED naming the cap and the remainder
    violation: one cap is never decremented without the other
    source: NFR4

  - id: BR2.5
    statement: reserve is idempotent on operationRef, and an expired window is renewed or refused by name.
    category: policy
    applies_to: Reservation
    trigger: repeated reserve, or reserve on an expired window
    logic: Look up an existing reservation for (projectId, operationRef) FIRST and return it without running the refusal guards when it is settled, released or open inside its window — an idempotent retry is not new work. IF its window passed, renewal is new money: run the money-exception and overage guards first, then either extend expiresAt (hold still on the rows) or re-check both caps, re-apply the hold, clear expiredAt and extend, or refuse with CAP_REACHED; never renew around an open exception. IF no reservation exists, run the guards and claim the operationRef with INSERT ... ON CONFLICT (project_id, operation_ref) DO NOTHING before any cap arithmetic
    violation: a retry never double-reserves and never dispatches uncovered
    source: FR3.3

  - id: BR2.6
    statement: Settlement always books the actual charge, exactly once, and is recorded.
    category: calculation
    applies_to: Reservation, CapState, Settlement, Operation
    trigger: settle
    logic: IF the provider reported an amount THEN, in one transaction, book the spend against the recorded rows, write an immutable Settlement (actual, overage, providerRef, and lateSettlement = true exactly when the settle transaction starts at or after the reservation's expiresAt, whether or not the sweep has run) and mark the operation settled. IF a Settlement already exists for that reservation THEN return it unchanged and book nothing. IF the reservation was released and the provider now confirms a charge THEN write a Settlement with correctsRelease = true, book the spend, and keep releasedAt as the history of the wrong release
    violation: a charge is never left unrecorded, never recorded twice, and never silently un-corrected
    source: FR8.2

  - id: BR2.7
    statement: An overage pauses spending and is audited.
    category: policy
    applies_to: CapState, Project
    trigger: settle with actual > reserved
    logic: IF actual > reserved THEN write an Overage row (delta = actual − reserved, hardLimitBreached = actual > 1.5 × the reservation amount) and audit OVERAGE (and HARD_LIMIT_BREACH when the 1.5×-of-reservation threshold is passed), pause billable operations and autonomous runs, and return OVERAGE_UNACKNOWLEDGED on the next reserve while any Overage row for the project has acknowledgedAt null. The owner's acknowledgement sets acknowledgedAt and audits OVERAGE_ACKNOWLEDGED, which is the only thing that clears the refusal
    violation: no new reservation is issued while an overage is unacknowledged
    source: FR8.2

  - id: BR2.8
    statement: Only a proven non-charge releases; a dispatched call whose cost cannot be read becomes a money exception, never zero.
    category: policy
    applies_to: Operation, MoneyException
    trigger: a failed call, or reconciliation
    logic: IF the HTTP connection never opened (a definitive pre-send failure) OR the provider confirms no charge THEN release, idempotently on operationRef — a second release changes nothing; IF a usage record exists THEN settle it; ELSE open MONEY_EXCEPTION, place an OpsHold for the reserved (or estimated) amount against **both** the project and the portfolio caps, and block new reservations for the project until the owner resolves it. A released operation that later proves charged is corrected through BR2.6's correction path. Reconciliation revisits operations that are `dispatched`, and any released in the last 24 hours, so a premature release is corrected
    violation: releasing without proof is refused
    source: FR8.2

  - id: BR2.9
    statement: Expiry returns the reserved amount to the rows it drew from; it never blocks booking.
    category: policy
    applies_to: Reservation, CapState
    trigger: expiry, or settle after expiry
    logic: IF the window passes THEN return reservedMinor to drawnPortfolioRow and drawnProjectDay; a later settle still books the actual against those same rows and reports lateSettlement
    violation: an expired reservation never refuses the charge and never returns money to a different day
    source: FR3.3

  - id: BR2.10
    statement: The reservation window covers the capability's worst case.
    category: constraint
    applies_to: Reservation
    trigger: reserve
    logic: IF the capability timeout is T and attempts is N THEN expiresAt = now + T x (N + 1) + 5 minutes
    violation: a long call cannot outlive its own reservation silently
    source: FR3.3

  - id: BR2.11
    statement: The owner can act on a cap, and the default does not move.
    category: policy
    applies_to: Reservation, CapState, OverCapAuthorization
    trigger: CAP_REACHED
    logic: IF the owner authorizes one over-cap operation THEN store an OverCapAuthorization naming its projectId, operationRef, capKind and amount; a reservation may use it only after rolling back its failed standard attempt to a savepoint, only when projectId and operationRef match, and only on the cap named by capKind, where the resulting excess (spent + reserved + estimate − limit) must be at most amount — the other cap must still pass its own limit. Example: limit 500, spent+reserved 450, estimate 100, authorized 60 → excess 50 ≤ 60 is allowed; authorized 40 → excess 50 > 40 is refused. Consumption sets consumedAt in the same transaction; a second attempt is refused. IF the owner raises the cap THEN audit CAP_RAISED and move the limit
    violation: an over-cap authorization cannot be reused and cannot authorize two operations
    source: FR8.3

  - id: BR2.12
    statement: The best available provider is selected, and a downgrade needs the owner.
    category: policy
    applies_to: ProviderConfig, QualityEvaluation
    trigger: provider selection
    logic: IF qualityTarget is best THEN consider the full configured order; IF good THEN the first provider whose score is at least 0.7. A score older than 30 days is stale and treated as unknown, so that provider falls back to its configured position rather than winning on an old number. Among providers whose score equals the best available, take the cheapest that fits the ceiling; IF the best exceeds the ceiling THEN return QUALITY_BELOW_TARGET rather than choosing a lower scorer; a downgrade requires a quality_override approval
    violation: the hub returns QUALITY_OVERRIDE_REQUIRED rather than degrading
    source: FR3.5

  - id: BR2.13
    statement: The provider and model are recorded with every call.
    category: policy
    applies_to: Operation
    trigger: dispatch and settle
    logic: IF a call completes THEN record provider, model, quality evidence, actual cost and usage
    violation: a call without its provider record is a defect
    source: FR3.6

  - id: BR2.14
    statement: Media is project-scoped and links expire.
    category: constraint
    applies_to: MediaObject, DeliveryGrant
    trigger: put, get, delivery link
    logic: IF a media read names another project THEN NotFound; a delivery link expires after 7 days or 5 downloads
    violation: no cross-project read and no unbounded link
    source: FR7.5

  - id: BR2.15
    statement: Two concurrent reserves for one operationRef create one reservation.
    category: constraint
    applies_to: Reservation
    trigger: concurrent reserve on the same operationRef
    logic: Claim the reservation first with INSERT ... ON CONFLICT (project_id, operation_ref) DO NOTHING RETURNING, before any cap arithmetic; only the inserting transaction touches the caps, the other reads the existing row under FOR UPDATE and returns it (or renews it per BR2.5)
    violation: the cap totals never move twice for one operation
    source: FR3.3
```

## Summary

| Rule | In one line | Source |
|---|---|---|
| BR2.1 | One worker per job; status visible | FR3.1 |
| BR2.2 | Three attempts, jitter, no retry on permanent errors | FR3.2 |
| BR2.3 | No reservation, no provider call | FR3.3 |
| BR2.4 | Both caps move atomically | NFR4 |
| BR2.5 | reserve is idempotent | FR3.3 |
| BR2.6 | Every actual is booked | FR8.2 |
| BR2.7 | Overage pauses and is audited | FR8.2 |
| BR2.8 | Unreadable cost is an exception, never zero | FR8.2 |
| BR2.9 | Expiry returns, never blocks | FR3.3 |
| BR2.10 | The window covers the worst case | FR3.3 |
| BR2.11 | Over-cap is one named operation | FR8.3 |
| BR2.12 | Quality first; no silent downgrade | FR3.5 |
| BR2.13 | Provider recorded every time | FR3.6 |
| BR2.14 | Media is project-scoped; links expire | FR7.5 |
| BR2.15 | One reservation per operationRef, even under a race | FR3.3 |
