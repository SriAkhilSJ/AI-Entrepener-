# Performance Requirements — U2 Runtime

Derived from `functional-design/functional-spec.md`, `functional-design/rules.md`, `inception/requirements-analysis/requirements.md`.

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR3.1 | Job status is visible after a request | status readable within 60 s of enqueue, warm | timing test on the run route |
| NFR3.2 | reserve round trip | p95 ≤ 100 ms, including both cap rows | 1,000 sequential reserves on a seeded cap |
| NFR3.3 | settle round trip | p95 ≤ 100 ms | 1,000 settlements |
| NFR3.4 | Reconciliation pass | a 1,000-operation backlog settles in ≤ 60 s | seeded backlog test |
| NFR3.5 | Media put/get | 5 MB image put ≤ 10 s; read ≤ 3 s on the free tier | storage timing test |
| NFR3.6 | Provider call budget | reasoning 120 s, image 180 s, video 600 s, search 20 s, render 300 s, each with ≤ 2 retries | stub test per capability |

Cold start is measured and reported separately; it is never folded into a warm p95.
