# Reliability Design — U2 Runtime

Derived from `nfr-requirements/reliability-requirements.md`. This is the money algorithm, written so a reviewer can check it line by line.

## The reserve algorithm (NFR4.1, NFR4.4)

```
transaction:
  -- 1. an existing reservation is answered first: an idempotent retry is not new work
  existing = SELECT * FROM reservation WHERE project_id=:p AND operation_ref=:ref FOR UPDATE
  if existing is not null:
      if existing.settled_at is not null or existing.released_at is not null: return existing
      if now < existing.expires_at: return existing                  -- open and covered
      -- renewal is new money: the refusal guards apply before it can proceed
      if exists money_exception(project, resolved_at is null): return MONEY_EXCEPTION_OPEN
      if exists overage(project, acknowledged_at is null):     return OVERAGE_UNACKNOWLEDGED
      if existing.expired_at is null:                                -- hold still on the rows
          UPDATE reservation SET expires_at = :newExpiry WHERE id = existing.id
          return the updated row
      -- expired and swept: re-apply the reservation's RECORDED reservedMinor (not a new estimate)
      rows = UPDATE cap_state SET reserved_minor = reserved_minor + existing.reserved_minor
              WHERE cap_row_id IN (existing.drawn_portfolio_row, existing.drawn_project_day)
                AND spent_minor + reserved_minor + existing.reserved_minor <= limit_minor
              RETURNING cap_row_id
      if rows != 2:
          ROLLBACK                                    -- never leave one row incremented
          return CAP_REACHED
      UPDATE reservation SET expires_at = :newExpiry, expired_at = null WHERE id = existing.id
      return the updated row

  -- 2. new work: refusal guards, then claim the operationRef BEFORE any cap arithmetic
  if exists money_exception(project, resolved_at is null): return MONEY_EXCEPTION_OPEN
  if exists overage(project, acknowledged_at is null):     return OVERAGE_UNACKNOWLEDGED

  INSERT INTO reservation (project_id, operation_ref, expires_at)
       VALUES (:p, :ref, :newExpiry)
       ON CONFLICT (project_id, operation_ref) DO NOTHING
       RETURNING *
  if no row inserted:
      ROLLBACK
      return the existing reservation for (:p, :ref)   -- a concurrent claim won

  -- 3. both rows must exist before the conditional update; capture their ids now
  INSERT INTO cap_state ... ON CONFLICT DO NOTHING       -- portfolio row
  INSERT INTO cap_state ... ON CONFLICT DO NOTHING       -- project-day row
  capRows = SELECT cap_row_id, scope FROM cap_state
             WHERE (scope='portfolio') OR (scope='project' AND project_id=:p AND day=:today)
  portfolioRow = capRows.portfolio.cap_row_id
  projectDayRow = capRows.project.cap_row_id
  INSERT INTO cost_estimate (project_id, capability, estimate_minor, ceiling_minor)
       VALUES (:p, :capability, :estimate, :ceiling) RETURNING estimate_id

  -- 3. reserve up to both limits, atomically; a partial match is undone, not kept
  SAVEPOINT before_caps
  rows = UPDATE cap_state SET reserved_minor = reserved_minor + :estimate
          WHERE ((scope='portfolio') OR (scope='project' AND project_id=:p AND day=:today))
            AND spent_minor + reserved_minor + :estimate <= limit_minor
          RETURNING cap_row_id, scope

  if rows != 2:
      ROLLBACK TO SAVEPOINT before_caps      -- undo any single-row increment from above
      -- 3a. the owner's one-operation authorization, validated field by field
      auth = SELECT * FROM over_cap_authorization
              WHERE project_id=:p AND operation_ref=:ref AND consumed_at IS NULL
              FOR UPDATE
      if auth is null:
          ROLLBACK
          return CAP_REACHED
      if auth.project_id != :p OR auth.operation_ref != :ref:
          ROLLBACK
          return OVER_CAP_NOT_AUTHORIZED
      -- the authorization bounds the resulting EXCESS, not the estimate:
      -- for the authorized scope, spent + reserved + estimate may exceed limit by at most auth.amount_minor
      -- cap kind maps to scope: portfolio_lifetime -> 'portfolio', project_daily -> 'project'
      authScope = CASE auth.cap_kind WHEN 'portfolio_lifetime' THEN 'portfolio' ELSE 'project' END
      rows = UPDATE cap_state SET reserved_minor = reserved_minor + :estimate
              WHERE cap_row_id IN (:portfolioRow, :projectDayRow)
                AND ( spent_minor + reserved_minor + :estimate <= limit_minor
                      OR ( scope = authScope
                           AND spent_minor + reserved_minor + :estimate <= limit_minor + auth.amount_minor ) )
              RETURNING cap_row_id
      if rows != 2:
          ROLLBACK
          return CAP_REACHED
      UPDATE over_cap_authorization SET consumed_at = now() WHERE id = auth.id
      audit OVER_CAP_AUTHORIZED
  -- the estimate row created in step 2 is the one the reservation points at
  UPDATE reservation SET drawn_portfolio_row = :portfolioRow, drawn_project_day = :projectDayRow,
                         estimate_id = :estimateId, reserved_minor = :estimate,
                         expires_at = :newExpiry, expired_at = null
   WHERE project_id=:p AND operation_ref=:ref
  COMMIT
```

The savepoint is what makes the over-cap path safe: the failed first attempt leaves **no** row incremented, so the authorized update starts from clean balances. An authorization names one cap kind and one amount; the other cap is still checked normally, so an authorization to exceed the portfolio cap cannot also bypass the daily cap.

The reservation row is claimed in step 1 with only `projectId`, `operationRef` and the window filled (a **claim**); `estimateId`, `reservedMinor` and the two drawn rows are written in the same transaction before commit, and a CHECK refuses a committed row with them null.

The reservation is claimed before any money moves, which is what makes a racing twin return the same reservation instead of `CAP_REACHED`. The over-cap authorization is the only path past a full cap, it is consumed in the same transaction, and it cannot be reused.

The parentheses are load-bearing: SQL binds `AND` tighter than `OR`, so without them the cap test would apply only to the project-day row and the portfolio cap would never be enforced. A test where the portfolio cap is reached while the day still has room must return `CAP_REACHED`.

The two upserts are why the first reserve of a new project-day works: no row exists yet, so the update would otherwise match nothing and be misread as a full cap.

`today` is the Asia/Kolkata calendar date at the instant the transaction starts (UTC+05:30). The row the reserve draws is stored by `capRowId`, and every later settle, expiry and hold addresses the row by that id, so a midnight boundary can never move a charge to another day.

## The settle algorithm (NFR4.2, NFR4.3)

```
transaction:
  r = SELECT * FROM reservation WHERE project_id=:p AND operation_ref=:ref FOR UPDATE
  if r is null: return UnknownOperation

  s = SELECT * FROM settlement WHERE project_id=:p AND operation_ref=:ref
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
  -- settle and exception resolution converge here, in the same transaction
  ex = SELECT * FROM money_exception WHERE project_id=:p AND operation_ref=:ref AND resolved_at IS NULL FOR UPDATE
  if ex is not null:
      UPDATE money_exception SET resolved_at=now()
      hold = SELECT * FROM ops_hold WHERE exception_id=ex.id AND released_at IS NULL FOR UPDATE
      if hold is not null:
          if r.expired_at IS NOT NULL OR r.released_at IS NOT NULL:
              UPDATE cap_state SET reserved_minor = reserved_minor - hold.held_minor
               WHERE cap_row_id IN (hold.drawn_portfolio_row, hold.drawn_project_day)
          UPDATE ops_hold SET released_at=now() WHERE id=hold.id
  if :actual > r.reserved_minor: write Overage; audit OVERAGE; if > 1.5x HARD_LIMIT_BREACH; pause
  COMMIT
```

`resolveException` is a thin wrapper over this same transaction: it calls `settle` with the owner's actual, and the exception closes, the hold releases and the Settlement is written together. There is no second path that could leave the project paused after the charge is booked.

The settlement existence check happens **after** the reservation is locked, so a second settle that was waiting on that lock sees the committed row and returns it instead of raising a uniqueness error. The `ON CONFLICT` arm covers the remaining window between the check and the insert: the loser rolls back its own cap update before returning the winner's result.

## Released, settled, corrected

A release is a statement that no charge happened; it is not infallible. When the provider later confirms one, the correction path books the actual and records `correctsRelease` in the Settlement, leaving `releasedAt` as the history. The `FOR UPDATE` on the reservation serialises a correction against a concurrent settle, and the Settlement's unique keys make a second booking impossible.

**The correction does not depend on the sweep.** `settle` is callable at any time for any reservation that has no Settlement — including a provider callback or a reconciliation run months later. The 24-hour revisit window is how often reconciliation *looks*; it is not the only door a charge can come through. A charge is never lost because the window closed.

## Open exceptions and the portfolio (NFR4.3)

An unreadable cost is not project-local: the ₹500 lifetime cap is shared. The arithmetic, exactly:

1. Opening an exception locks the reservation row with `SELECT ... FOR UPDATE`, then first checks for an open exception on this `(projectId, operationRef)`: if one exists it is returned and **no second OpsHold is created** (idempotent, including under concurrent reconciliation). Otherwise it reads `expiredAt`, `settledAt`, `releasedAt` under that lock and records an `OpsHold` carrying the **same two row anchors** as the reservation and `heldMinor` = the reserved amount (or the estimate when the hold already expired). Because the expiry sweep takes the same lock, the two cannot interleave.
2. **Reservation still holding its own hold** — open, or expired but not yet swept, which includes the window between the reservation's expiry and the exception's eligibility; the sweep now skips reservations with an open exception, so this state persists: the OpsHold reclassifies it and adds nothing to `reserved_minor`.
3. **Reservation expired and swept** (or **released**): its hold was returned, so the OpsHold re-applies the full `heldMinor` to those same two rows — `reserved_minor = reserved_minor + heldMinor` — which is what actually reduces the room other projects can use.
4. `resolveException(exceptionId, actual, note)` runs **one transaction** that:
   - calls the settle path for that reservation, which writes the Settlement, books `actual` to `spent_minor`, releases the reservation's own hold if it is still held, marks the operation settled and the reservation closed;
   - then releases only the part the OpsHold actually re-applied: `reserved_minor = reserved_minor - heldMinor` when step 3 applied, and nothing when step 2 reclassified. It never subtracts the same rupees twice.
   On whichever day the two rows belong to, never on today.
5. A hold is never released on assumption; only that settlement closes it, and the Settlement is the record of what was actually booked.

A test opens an exception on day D, resolves it on D+1, and asserts both the portfolio row and **the D row** return to their prior values while `spent` equals the actual.

## Release and exceptions (NFR4.3)

- `release` is the same null-guarded update; it requires proof (pre-send failure or provider non-charge).
- An unreadable usage record opens `money_exception` in the same transaction and blocks new reserves at the cap read.

## Expiry (NFR4.5)

- Each sweep candidate is taken with `SELECT ... FOR UPDATE` on its reservation row, and **after the lock** the sweep re-checks `expired_at IS NULL AND settled_at IS NULL AND released_at IS NULL AND no open money exception`. Only then does it set `expired_at` and return `reserved_minor` to `drawn_portfolio_row` and `drawn_project_day` **once**.
- Exception opening takes the same `SELECT ... FOR UPDATE` lock before reading `expired_at`, so a sweep and an exception-open on one reservation are serialised: either the sweep wins and the exception sees `expired_at` set (and re-applies the hold), or the exception wins and the sweep sees the open exception (and skips). `reserved_minor` can never go negative from this race.
- A released reservation's hold was already returned at release; the `released_at IS NULL` guard stops the sweep subtracting it a second time.
- A later settle on an expired reservation sees `expired_at` set, adds only the actual, and never returns the hold a second time.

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
