# Reliability Design — U2 Runtime

Derived from `nfr-requirements/reliability-requirements.md`. This is the money algorithm, written so a reviewer can check it line by line.

## The reserve algorithm (NFR4.1, NFR4.4)

```
transaction:
  existing = SELECT * FROM reservation WHERE operation_ref=:ref FOR UPDATE
  if existing: return it                                 -- BR2.5, before any cap arithmetic

  -- both rows must exist before the conditional update
  INSERT INTO cap_state ... ON CONFLICT DO NOTHING       -- portfolio row
  INSERT INTO cap_state ... ON CONFLICT DO NOTHING       -- project-day row

  rows = UPDATE cap_state SET reserved_minor = reserved_minor + :estimate
          WHERE ((scope='portfolio') OR (scope='project' AND project_id=:p AND day=:today))
            AND spent_minor + reserved_minor + :estimate <= limit_minor
          RETURNING scope
  if rows != 2: ROLLBACK → CAP_REACHED
  INSERT reservation(... drawn_portfolio_row, drawn_project_day ...)
       ON CONFLICT (operation_ref) DO NOTHING RETURNING *
  if no row inserted: ROLLBACK and return the existing reservation
  COMMIT
```

The parentheses are load-bearing: SQL binds `AND` tighter than `OR`, so without them the cap test would apply only to the project-day row and the portfolio cap would never be enforced. A test where the portfolio cap is reached while the day still has room must return `CAP_REACHED`.

The two upserts are why the first reserve of a new project-day works: no row exists yet, so the update would otherwise match nothing and be misread as a full cap.

## The settle algorithm (NFR4.2, NFR4.3)

```
transaction:
  r = SELECT * FROM reservation WHERE operation_ref=:ref FOR UPDATE
  if r is null: return UnknownOperation

  s = SELECT * FROM settlement WHERE reservation_id = r.id
  if s is not null: return s                -- re-checked while holding the lock

  if r.released_at IS NOT NULL: correctsRelease = true
  if r.expired_at IS NULL AND r.released_at IS NULL:
      UPDATE cap_state SET reserved_minor = reserved_minor - r.reserved_minor
       WHERE id IN (r.drawn_portfolio_row, r.drawn_project_day)
  UPDATE cap_state SET spent_minor = spent_minor + :actual
   WHERE id IN (r.drawn_portfolio_row, r.drawn_project_day)
  INSERT settlement(...) ON CONFLICT (reservation_id) DO NOTHING RETURNING *
  if no row inserted:                       -- a racing settle committed first
      ROLLBACK                              -- undo this cap update
      return the settlement that now exists
  UPDATE reservation SET settled_at=now()
  UPDATE operation  SET state='settled'
  if :actual > r.reserved_minor: write Overage; audit OVERAGE; if > 1.5x HARD_LIMIT_BREACH; pause
  COMMIT
```

The settlement existence check happens **after** the reservation is locked, so a second settle that was waiting on that lock sees the committed row and returns it instead of raising a uniqueness error. The `ON CONFLICT` arm covers the remaining window between the check and the insert: the loser rolls back its own cap update before returning the winner's result.

## Released, settled, corrected

A release is a statement that no charge happened; it is not infallible. When the provider later confirms one, the correction path books the actual and records `correctsRelease` in the Settlement, leaving `releasedAt` as the history. The `FOR UPDATE` on the reservation serialises a correction against a concurrent settle, and the Settlement's unique keys make a second booking impossible.

## Open exceptions and the portfolio (NFR4.3)

An unreadable cost is not project-local: the ₹500 lifetime cap is shared. The arithmetic, exactly:

1. The exception records an `OpsHold` carrying the **same two row anchors** as the reservation and `heldMinor` = the reserved amount (or the estimate when the hold already expired).
2. **If the reservation is still open**, its own hold on those rows already reserves the money; the OpsHold adds nothing, and is marked as reclassification (`heldMinor` recorded, reserved unchanged).
3. **If the reservation expired**, its hold was returned, so the OpsHold re-applies `heldMinor` to those same two rows — `reserved_minor = reserved_minor + heldMinor` — which is what actually reduces the room other projects can use.
4. `resolveException(exceptionId, actual, note)` books the actual to `spent_minor` on those rows, subtracts `heldMinor` from `reserved_minor` (the part still held), and closes the exception — on whichever day the two rows belong to, never on today.
5. A hold is never released on assumption; only a settlement closes it.

A test opens an exception on day D, resolves it on D+1, and asserts both the portfolio row and **the D row** return to their prior values while `spent` equals the actual.

## Release and exceptions (NFR4.3)

- `release` is the same null-guarded update; it requires proof (pre-send failure or provider non-charge).
- An unreadable usage record opens `money_exception` in the same transaction and blocks new reserves at the cap read.

## Expiry (NFR4.5)

- The sweep sets `expired_at` on open reservations past `expires_at` and returns `reserved_minor` to `drawn_portfolio_row` and `drawn_project_day` **once**, guarded by `WHERE expired_at IS NULL AND settled_at IS NULL`.
- A later settle on that reservation sees `expired_at` set, adds only the actual, and never returns the hold a second time. `reserved_minor` never goes below zero, and `sum(spent)` still equals the settled actuals.

## Crash (NFR4.7) and outage (NFR4.8)

- The `operation` row is written before the network call, so a killed process leaves evidence; reconciliation closes it.
- Every call runs under a 5 s statement timeout; a database failure rolls back the transaction and returns `StoreUnavailable`.

## Invariants the tests assert

1. **Portfolio spend** equals the sum of settled actuals (`sum(spent) on the portfolio row == sum(settlement.actual)`); project-day spend equals the sum of that day's settled actuals. The two are never added together — the portfolio row already includes every project.
2. A reservation has at most one Settlement.
3. An open reservation's amount is never counted as spent.
4. Two racing reserves never exceed either cap.
5. Every dispatched operation ends settled, released-with-proof, or exception.
6. **Portfolio cap with day room left:** a reserve that would cross the ₹500 lifetime limit while the ₹10 day still has room returns `CAP_REACHED`.
7. **Expiry then late settle:** the hold is returned once, `reserved_minor` never goes below zero, and the portfolio spend still equals the settled actuals.
8. **Open exception:** a hold that actually reduces `reserved_minor` on the recorded rows, so a healthy project cannot spend the possibly-gone money; opened on one day and resolved on the next, both rows return to their prior values.
9. **Correction:** a released operation later charged produces one Settlement with `correctsRelease`, and no double booking.
10. **Concurrent duplicate settle:** two settles racing on one operationRef both receive the same Settlement, and portfolio spend moves once.
11. **Reserve on an existing operationRef is never told the cap is full:** the existing reservation is returned before the cap arithmetic runs.

## Reconciliation eligibility (one constant)

`revisableAt = dispatchedAt + capabilityTimeout × (maxAttempts + 1) + 10 minutes`. The sweep, the reliability tests and the scalability batch all use this expression; a call inside its window is never closed early. Released operations are revisited for 24 hours.
