# Reliability Requirements — U2 Runtime

The money invariants are the reliability requirement here.

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR4.1 | Atomic reserve | both cap rows increment in one transaction or neither does | failure-injected transaction test |
| NFR4.2 | Idempotent reserve, settle and release | a replay on the same `operationRef` changes nothing and returns the first result | replay test per operation |
| NFR4.3 | No unrecorded spend | every dispatched call ends `settled`, `released` with proof, or `exception` | reconciliation test with a crashed process |
| NFR4.4 | Overage is booked in full | actual above the reservation books the actual, writes `OVERAGE`, and pauses the project | overage test |
| NFR4.5 | Expiry accounting | expiry returns the reserved amount to the rows it drew from; a late settle still books | midnight-crossing test with an injected clock |
| NFR4.6 | Cap under concurrency | 50 parallel reserves against a ₹10 day never exceed it | concurrency test |
| NFR4.7 | Crash safety | a killed worker leaves a `dispatched` operation that reconciliation settles | process-kill simulation |
| NFR4.8 | Database outage | reserve and settle return `StoreUnavailable` within 5 s; nothing is half-applied | stopped-database test |

The checkpoint command (`typecheck, lint, coverage, build`) runs these; the money tests are not optional.
