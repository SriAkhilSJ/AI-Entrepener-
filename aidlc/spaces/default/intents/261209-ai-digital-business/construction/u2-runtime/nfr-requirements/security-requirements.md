# Security Requirements — U2 Runtime

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR7.1 | Provider credentials | read from U1's secret store at call time, held in memory only, never logged, never returned in a response | leak test with a planted key |
| NFR7.2 | Provider failures | a provider error body is scrubbed of keys and prompt content before it is logged | failure-path test |
| NFR7.3 | Media isolation | a read or delete naming another project is `NotFound`, including through a delivery link | two-project test |
| NFR7.4 | Delivery links | signed, project-scoped, expire after 7 days or 5 downloads, and are refused after either | boundary test |
| NFR7.5 | Job payloads | a job carries `projectId` and a schema-validated payload; unknown fields are rejected | validation test |
| NFR7.6 | Provider egress | the only outbound hosts are the configured providers; a redirect to another host is refused | SSRF test |
