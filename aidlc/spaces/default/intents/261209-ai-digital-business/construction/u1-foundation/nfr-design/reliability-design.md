# Reliability Design — U1 Foundation

Derived from `nfr-requirements/reliability-requirements.md`.

## NFR4.1 — Atomic writes

- One `UnitOfWork` wrapper opens a transaction, runs the mutation and its audit append, and commits once. A thrown error rolls both back. There is no path that commits a mutation before its audit row.

## NFR4.2 — Snapshot integrity

- The export computes SHA-256 over the ciphertext and stores it beside the snapshot. Import verifies before writing; a mismatch raises `SnapshotCorrupt` and applies nothing.

## NFR4.3 — Recovery

- Import restores identity (same ids) in dependency order inside one transaction. The round-trip test exports the seeded fixture, wipes the store, imports, and compares a record digest. Scheduling and drills remain U9/C15.

## NFR4.4 — Database outage

- Every repository call has a 5 s statement timeout and returns a typed `StoreUnavailable`. No automatic retry on a write; a read may be retried once by the caller, never by the repository. The console renders an error state, not a stale success.

## NFR4.5 — Audit durability

- `activity_entry` has no update or delete grant for the app role; the audit writer only inserts. A uniqueness constraint on `(projectId, entryId)` prevents a duplicate from a retry.

## NFR4.6 — Session safety

- The session lookup is per request against the store, not a cached claim. Revocation is one update; the next request sees it. An expired session is refused, not refreshed.

## Failure taxonomy

`ValidationError`, `Unauthenticated`, `Forbidden`, `NotFound`, `MissingProjectScope`, `SecretMissing`, `Conflict`, `StoreUnavailable` — each maps to one HTTP status and one log event. An unhandled error is a defect, not a 500-by-default excuse.
