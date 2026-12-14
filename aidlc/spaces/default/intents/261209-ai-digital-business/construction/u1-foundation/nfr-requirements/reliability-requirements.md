# Reliability Requirements — U1 Foundation

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR4.1 | Atomic writes | A project create, a lifecycle change and a settings update each commit with their audit entry in one transaction, or not at all | Failure-injection test that aborts the audit append and asserts the change rolled back |
| NFR4.2 | Snapshot integrity | A snapshot carries a checksum; an import with a bad checksum applies nothing | Corrupted-snapshot test |
| NFR4.3 | Recovery | A round trip of the seeded store restores every record with the same identity | Recovery test (Bolt 1's mechanism; scheduling and drills are U9/C15) |
| NFR4.4 | Database outage | A repository call fails with a typed error within 5 s; no retry that could duplicate a write; the console shows an error state | Timeout test with a stopped database |
| NFR4.5 | Audit durability | An audit entry is written once and never mutated; a duplicate append for the same action is impossible within the transaction | Constraint test |
| NFR4.6 | Session safety | An expired or revoked session is refused on the next request, not cached | Revocation test |

Availability follows the free host: no uptime SLA is claimed. What is claimed is that no write is lost and no record is corrupted.
