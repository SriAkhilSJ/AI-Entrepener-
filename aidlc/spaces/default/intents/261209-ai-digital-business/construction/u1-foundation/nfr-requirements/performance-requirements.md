# Performance Requirements — U1 Foundation

Unit: `u1-foundation`. Design inputs: `functional-design/functional-spec.md`, `functional-design/rules.md`.

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR1.1 | Sign-in completes within budget on the free host | p95 ≤ 500 ms warm; p95 ≤ 1.5 s cold | Timing test on the seeded account, 100 sequential attempts |
| NFR1.2 | Project list and project detail load | p95 ≤ 300 ms for up to 10 projects | Repository timing test with a 10-project fixture |
| NFR1.3 | A lifecycle change persists and returns | p95 ≤ 150 ms | Repository timing test |
| NFR1.4 | Audit list page of 50 entries | p95 ≤ 250 ms | Query test with 5,000 seeded entries |
| NFR1.5 | Snapshot export of a 10-project store | ≤ 30 s; import ≤ 60 s | Recovery test on a seeded store |

All targets are measured on a warm request on the free tier; a cold start is reported separately and never silently folded into the warm number.
