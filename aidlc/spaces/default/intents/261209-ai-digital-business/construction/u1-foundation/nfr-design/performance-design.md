# Performance Design — U1 Foundation

Derived from `nfr-requirements/performance-requirements.md` and `functional-design/functional-spec.md`.

## NFR1.1 — Sign-in

- Password verification is CPU-bound: argon2id at the OWASP parameters takes ~150–250 ms by design. The API route does it off the request's critical path only in the sense that nothing else runs first; there is no separate queue.
- One indexed read on `owner.email`, one insert into `session`, one audit insert. No join, no ORM lazy load.
- The rate limiter is a single upsert on `(address, minute_bucket)`; it does not scan.
- Cold start is reported separately from warm p95, as the requirement says.

## NFR1.2 — Project list and detail

- `ProjectRepo.list` is one query over `project` filtered by `ownerId`, ordered by `createdAt`, and a single batched read of `lifecycle_state` for those ids. No N+1: the state row is fetched with `where projectId in (...)`.
- `get` is two primary-key reads (project, state).
- Indexes: `project(ownerId, createdAt)`, `lifecycle_state(projectId)`.

## NFR1.3 — Lifecycle change

- One `update` on `lifecycle_state`, one audit insert, one commit. The returned `Project` is composed in memory from the row just written, not re-read.

## NFR1.4 — Audit page

- Keyset pagination on `(projectId, occurredAt, entryId)` rather than OFFSET.
- Index `activity_entry(projectId, occurredAt desc, entryId)`. A 50-row page reads at most 51 rows.

## NFR1.5 — Snapshot export and import

- Export streams rows through a cursor and hashes as it writes; the file is never fully buffered.
- Import runs in one transaction, in dependency order (project → settings → state → connection → secrets → audit), with identity preserved.
- A 10-project fixture is the benchmark size.

## Budget check

NFR1.1–1.5 are measured by `npm run ci`'s timing test on the seeded fixture; a regression over target fails the build rather than printing a warning.
