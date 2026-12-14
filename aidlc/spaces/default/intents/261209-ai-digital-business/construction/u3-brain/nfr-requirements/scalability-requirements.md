# Scalability Requirements — U3 Brain

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR12.1 | Reports per project | up to 50 stored without a query change; latest first indexed by (projectId, createdAt) | fixture test |
| NFR12.2 | Sources per report | up to 50 sources stored and listed in one query | seeded test |
| NFR12.3 | Answers | an answer reads at most 3 reports, the strategy and one metrics projection call — no unbounded scan | call-count test |
| NFR12.4 | Search budget | a research run uses at most 8 search calls regardless of how many claims it checks | budget test |
