# Scalability Requirements — U2 Runtime

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR1.1 | Jobs per project per day | 500 jobs without a schema change; the run claim stays p95 ≤ 50 ms with 10,000 rows | seeded claim test |
| NFR1.2 | Reservation volume | 10,000 reservations per project per month; the cap read stays indexed on `(scope, projectId, day)` | query-plan check |
| NFR1.3 | Media | 1 GB per portfolio on the free tier; a 200 MB project stays within the read budget | storage fixture |
| NFR1.4 | Concurrency | two concurrent reserves never overdraw; the second waits or is refused, never both | 50 parallel reserve test |
| NFR1.5 | Reconciliation | the backlog sweep is cursor-based and never loads the table | memory ceiling test at 10,000 rows |

Limits are stated, not implied. When the free tier is outgrown, the answer is retention (U9/C15), not a schema change here.
