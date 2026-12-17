# Performance Requirements — U3 Brain

Derived from `functional-design/functional-spec.md` and `rules.md`.

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR11.1 | A research run for one niche | completes within 90 s on the free tier with at most 8 search calls | timing test with stub search |
| NFR11.2 | Strategy generation from a complete report | one reasoning call, p95 ≤ 30 s | stub test |
| NFR11.3 | Asking the Brain | first answer token within 5 s, full answer p95 ≤ 20 s | stub test |
| NFR11.4 | Metrics read | `readMetrics` p95 ≤ 200 ms for a rolling 7-day range | timing test |
| NFR11.5 | Grounding check | every answer checked in under 50 ms before return | unit timing test |
