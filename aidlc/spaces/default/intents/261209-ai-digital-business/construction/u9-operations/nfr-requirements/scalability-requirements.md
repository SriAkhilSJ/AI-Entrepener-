# Scalability Requirements — U9 Operations

Derived from v1 one-owner/multi-project ceiling (project rules: one owner until v1 earns; free hosting), NFR9, contract C15 and the free GitHub/Render limits.

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR47.1 | v1 backup data volume and memory ceiling | Support the v1 dataset up to 100,000 logical rows / 100 MB uncompressed across all U1–U7 tables; gzip + AES-256-GCM snapshot <= 50 MB stored per backup; retention 7 daily + 4 weekly <= 550 MB total store; backup/drill streams or batches bounded memory <= 256 MB process RAM (no whole-DB unbounded accumulation beyond the v1 cap); if a dataset exceeds the cap the job fails loudly with a closed error and alert rather than truncating/dropping tables or snapshots | `tests/ops/backup.test.ts` size/batch/oversize-refusal tests; storage quota warning at 80% |
| NFR47.2 | Concurrency, locking and growth behavior | Only one backup job and one restore/drill job run at a time (workflow `concurrency` group + advisory/file lock); backup reads one consistent snapshot (repeatable-read transaction / single-transaction dump) so concurrent writes never create a torn backup; monitor checks are stateless and safe to overlap (idempotent alert key); growth to 10 projects in v1 stays within backup/snapshot bounds and 30-minute restore timeout; no horizontal scaling, new service, queue or cache introduced | `tests/ops/backup.test.ts` concurrent-lock/consistent-snapshot tests, `tests/ops/monitor.test.ts` duplicate-alert idempotence, workflow concurrency assertions |
