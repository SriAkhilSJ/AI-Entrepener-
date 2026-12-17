# Scalability Design — U2 Runtime

Derived from `nfr-requirements/scalability-requirements.md`.

## NFR1.1 — Jobs

- Claim is `UPDATE job SET status='running', leased_until=… WHERE id = (SELECT id FROM job WHERE status='queued' OR leased_until < now() ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`. `SKIP LOCKED` keeps two workers from blocking each other at 10,000 rows.

## NFR1.2 — Reservations

- `cap_state` is one portfolio row and one row per `(projectId, day)`. Reads and writes are by primary key; the table grows one row per project-day, not per call.

## NFR1.3 — Media

- Rows are small; bytes live in storage. Retention (`retentionDays`) is applied by a sweep, and the free-tier ceiling is reported by `/api/ready` (U9).

## NFR1.4 — Concurrency

- The conditional `UPDATE … WHERE spent + reserved + $ <= limit` is the concurrency control. Two racing reserves either both succeed (room) or one sees zero rows and fails cleanly. No advisory locks.

## NFR1.5 — Reconciliation

- Cursor + batch of 100; memory is one batch, not the backlog.
