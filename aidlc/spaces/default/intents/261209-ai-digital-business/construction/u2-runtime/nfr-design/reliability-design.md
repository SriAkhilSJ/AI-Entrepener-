# Reliability Design — U2 Runtime

Derived from `nfr-requirements/reliability-requirements.md`. This is the money algorithm, written so a reviewer can check it line by line.

## The reserve algorithm (NFR4.1, NFR4.4)

```
transaction:
  -- both rows must exist before the conditional update
  INSERT INTO cap_state (scope, project_id, day, limit, spent, reserved)
       VALUES ('portfolio', null, null, :portfolioLimit, 0, 0)
       ON CONFLICT DO NOTHING
  INSERT INTO cap_state (scope, project_id, day, limit, spent, reserved)
       VALUES ('project', :p, :today, :dailyLimit, 0, 0)
       ON CONFLICT DO NOTHING

  rows = UPDATE cap_state
            SET reserved_minor = reserved_minor + :estimate
          WHERE ((scope='portfolio')
                 OR (scope='project' AND project_id=:p AND day=:today))
            AND spent_minor + reserved_minor + :estimate <= limit_minor
          RETURNING scope
  if rows != 2: ROLLBACK → CAP_REACHED
  INSERT reservation(... drawn_portfolio_row, drawn_project_day ...)
       ON CONFLICT (operation_ref) DO NOTHING
       RETURNING *
  if no row inserted:                                   -- a concurrent reserve won the race
      ROLLBACK (the cap updates in this transaction are undone)
      return the existing reservation for :ref
  COMMIT
```

The parentheses are load-bearing: SQL binds `AND` tighter than `OR`, so without them the cap test would apply only to the project-day row and the portfolio cap would never be enforced. A test where the portfolio cap is reached while the day still has room must return `CAP_REACHED`.

The two upserts are why the first reserve of a new project-day works: no row exists yet, so the update would otherwise match nothing and be misread as a full cap.

## The settle algorithm (NFR4.2, NFR4.3)

```
transaction:
  if a Settlement exists for :ref: return it            -- replay, however it arrives

  r = SELECT * FROM reservation WHERE operation_ref=:ref FOR UPDATE
  if r is null: return UnknownOperation

  if r.released_at IS NOT NULL:                          -- correction of a wrong release
      correctsRelease = true
  if r.expired_at IS NULL AND r.released_at IS NULL:
      UPDATE cap_state SET reserved_minor = reserved_minor - r.reserved_minor
       WHERE id IN (r.drawn_portfolio_row, r.drawn_project_day)
  UPDATE cap_state SET spent_minor = spent_minor + :actual
   WHERE id IN (r.drawn_portfolio_row, r.drawn_project_day)
  INSERT settlement(reservation_id, operation_ref, actual, overage, late, corrects_release, provider_ref)
  UPDATE reservation SET settled_at=now()
  UPDATE operation  SET state='settled'
  if :actual > r.reserved_minor: audit OVERAGE; if > 1.5x: HARD_LIMIT_BREACH; pause project
  COMMIT
```

The Settlement row is written in the same transaction as the cap update, so a replay — by the hub, a retry, or reconciliation — returns exactly what was booked the first time. There is no recomputation.

## Released, settled, corrected

A release is a statement that no charge happened; it is not infallible. When the provider later confirms one, the correction path books the actual and records `correctsRelease` in the Settlement, leaving `releasedAt` as the history. The `FOR UPDATE` on the reservation serialises a correction against a concurrent settle, and the Settlement's unique keys make a second booking impossible.

## Open exceptions and the portfolio (NFR4.3)

An unreadable cost is not project-local: the ₹500 lifetime cap is shared. An open exception therefore places an `OpsHold` equal to the reservation (or the estimate when the hold already expired) against **both** the project and the portfolio caps, so no other project can spend money that may already be gone. Resolving the exception settles the actual and releases the hold; the hold is never released on assumption.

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
8. **Open exception:** an OpsHold reduces the portfolio's available room, so a healthy project cannot spend the possibly-gone money.
9. **Correction:** a released operation later charged produces one Settlement with `correctsRelease`, and no double booking.

## Reconciliation eligibility (one constant)

`revisableAt = dispatchedAt + capabilityTimeout × (maxAttempts + 1) + 10 minutes`. The sweep, the reliability tests and the scalability batch all use this expression; a call inside its window is never closed early. Released operations are revisited for 24 hours.
