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
  COMMIT
```

The parentheses are load-bearing: SQL binds `AND` tighter than `OR`, so without them the cap test would apply only to the project-day row and the portfolio cap would never be enforced. A test where the portfolio cap is reached while the day still has room must return `CAP_REACHED`.

The two upserts are why the first reserve of a new project-day works: no row exists yet, so the update would otherwise match nothing and be misread as a full cap.

## The settle algorithm (NFR4.2, NFR4.3)

```
transaction:
  r = UPDATE reservation SET settled_at=now()
        WHERE operation_ref=:ref AND settled_at IS NULL AND released_at IS NULL
        RETURNING *
  if r is null: return the stored settlement (idempotent replay)
  if r.expired_at IS NULL:
      UPDATE cap_state SET reserved_minor = reserved_minor - r.reserved_minor,
                           spent_minor    = spent_minor + :actual
       WHERE id IN (r.drawn_portfolio_row, r.drawn_project_day)
  else:
      -- expiry already returned the hold; only the spend is new
      UPDATE cap_state SET spent_minor = spent_minor + :actual
       WHERE id IN (r.drawn_portfolio_row, r.drawn_project_day)
  if :actual > r.reserved_minor: audit OVERAGE; if > 1.5x: audit HARD_LIMIT_BREACH; pause project
  COMMIT
```

A second settle cannot book; it returns the first result. `reserved_minor` never goes below zero, because the subtraction happens only while the hold is still on the row.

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

1. `sum(spent) == sum(settled actuals)` after any sequence.
2. A reservation can be settled at most once.
3. An open reservation's amount is never counted as spent.
4. Two racing reserves never exceed either cap.
5. Every dispatched operation ends settled, released-with-proof, or exception.
6. **Portfolio cap with day room left:** a reserve that would cross the ₹500 lifetime limit while the ₹10 day still has room returns `CAP_REACHED` — the parenthesised predicate is what makes this true.
7. **Expiry then late settle:** the hold is returned once, `reserved_minor` never goes below zero, and `sum(spent)` equals the settled actuals.
