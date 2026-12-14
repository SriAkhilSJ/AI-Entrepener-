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
    logic: IF a reservation already exists for the operationRef AND is open THEN return it unchanged; IF it is settled or released THEN return it closed and never re-reserve the same operationRef; IF it is open but expired THEN re-check both caps and extend expiresAt in the same row, or return CAP_REACHED
    violation: a retry never double-reserves and never dispatches uncovered
    source: FR3.3

  - id: BR2.6
    statement: Settlement always books the actual charge, exactly once.
    category: calculation
    applies_to: Reservation, CapState, Operation
    trigger: settle
    logic: IF the provider reported an amount AND the operation is still open THEN book it in full, increase spent, decrease reserved; never truncate or refuse; return overageMinor and hardLimitBreached. IF the operation is already settled THEN return the first result unchanged and book nothing, so a retried settle cannot double-book
    violation: a charge is never left unrecorded, and never recorded twice
    source: FR8.2

  - id: BR2.7
    statement: An overage pauses spending and is audited.
    category: policy
    applies_to: CapState, Project
    trigger: settle with actual > reserved
    logic: IF actual > reserved THEN write OVERAGE (and HARD_LIMIT_BREACH above 1.5x), pause billable operations and autonomous runs, and return OVERAGE_UNACKNOWLEDGED on the next reserve until the owner acknowledges
    violation: no new reservation is issued while an overage is unacknowledged
    source: FR8.2

  - id: BR2.8
    statement: Only a proven non-charge releases; a dispatched call whose cost cannot be read becomes a money exception, never zero.
    category: policy
    applies_to: Operation, MoneyException
    trigger: a failed call, or reconciliation
    logic: IF the HTTP connection never opened (a definitive pre-send failure) OR the provider confirms no charge THEN release, idempotently on operationRef — a second release changes nothing; IF a usage record exists THEN settle it; ELSE open MONEY_EXCEPTION and block new reservations for the project until the owner resolves it. Reconciliation revisits operations that are `dispatched`, and any released in the last 24 hours, so a premature release is corrected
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
    logic: IF the owner authorizes one over-cap operation THEN store an OverCapAuthorization naming its operationRef, cap and amount; the reservation that uses it must set consumedAt in the same transaction, and a second attempt is refused because the authorization is already consumed. IF the owner raises the cap THEN audit CAP_RAISED and move the limit
    violation: an over-cap authorization cannot be reused and cannot authorize two operations
    source: FR8.3

  - id: BR2.12
    statement: The best available provider is selected, and a downgrade needs the owner.
    category: policy
    applies_to: ProviderConfig, QualityEvaluation
    trigger: provider selection
    logic: IF a cheaper provider's measured score is equal or higher THEN it may be used; ELSE select the highest score in the configured order; a downgrade requires a quality_override approval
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
