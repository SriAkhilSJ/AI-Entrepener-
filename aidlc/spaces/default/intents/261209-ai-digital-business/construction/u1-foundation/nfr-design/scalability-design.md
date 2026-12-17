# Scalability Design — U1 Foundation

Derived from `nfr-requirements/scalability-requirements.md`.

## NFR3.1 — Project count

- The repository is written for `list()` over the owner's projects; tenancy bounds the set, so growth is by rows, not by schema change. The portfolio screen composes at most 10 rows without a fan-out.

## NFR3.2 — Concurrent sessions

- Sessions are rows, not process state; two concurrent requests carry different session ids and never share a mutable object. A third session is allowed; revocation targets a specific id.

## NFR3.3 — Audit growth

- Keyset pagination keeps page cost flat as the table grows. The composite index `(projectId, occurredAt desc, entryId)` is the only access path; a sequential scan on this table would fail the query-plan test.

## NFR3.4 — Snapshot size

- Export is a cursor stream to an encrypted file; peak memory is one row plus the cipher buffer. Import streams the same way inside one transaction and fails whole on any row error.

## Limits stated, not implied

- One writer; no sharding; no caching layer. If the free tier's storage or row limits are approached, the answer is retention (C15 in U9), not a schema change here.
