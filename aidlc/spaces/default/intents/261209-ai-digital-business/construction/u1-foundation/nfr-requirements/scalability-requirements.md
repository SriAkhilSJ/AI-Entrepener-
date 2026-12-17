# Scalability Requirements — U1 Foundation

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR3.1 | Project count per owner | 1–10 projects without a query change; the portfolio remains within NFR1.2 at 10 | Fixture test at 10 projects |
| NFR3.2 | Concurrent sessions | Two owner sessions active at once; a third allowed; no shared mutable session state | Concurrency test |
| NFR3.3 | Growth of the audit table | 100,000 entries per project stays within NFR1.4 for a 50-row page via an index on `(projectId, occurredAt)` | Query plan check and seeded timing test |
| NFR3.4 | Snapshot size | A 10-project store exports within the free-tier storage limit; the export is streamed, not held twice in memory | Export test at the fixture size |

U1 is the tenancy root; its limits bound every later unit. The design assumes a single writer and no horizontal sharding in version one.
