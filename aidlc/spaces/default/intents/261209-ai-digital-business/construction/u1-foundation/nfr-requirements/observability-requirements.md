# Observability Requirements — U1 Foundation

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR5.1 | Structured logs | Every log line is JSON with `level`, `event`, `projectId` (when project-scoped), `actor` and a correlation id; no secret and no customer PII | Log-shape test and the leak test |
| NFR5.2 | Business audit | Every U1 mutation has exactly one `ActivityEntry`; the audit is the business record, not a log | Covered by NFR4.5 |
| NFR5.3 | Sign-in visibility | Failed and successful sign-ins are recorded with the source address and never the password | Auth test |
| NFR5.4 | Error surfacing | A typed error reaches the caller and is counted; no silent catch | Code review and error-path tests |
| NFR5.5 | Readiness | U1 exposes its database reachability to U9's `/api/ready`; U1 itself does not serve the endpoint | Integration test in Bolt 9 |

U1 does not own dashboards or alerting; it supplies the events U9's health surface and the owner's audit view read.
