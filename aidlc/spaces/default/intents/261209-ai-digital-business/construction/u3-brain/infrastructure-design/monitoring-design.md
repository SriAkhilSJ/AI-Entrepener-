# Monitoring Design — U3 Brain

| Signal | Source | Threshold | Action |
|---|---|---|---|
| `research.claim_dropped` ratio | structured log | > 50% of claims in a run | the search provider is returning poor pages — check the provider |
| `brain.answer_refused` | structured log | any | investigate the grounding failure; never bypass |
| Research run duration | log | > 90 s | warning; the search budget or provider latency regressed |
| Stuck `Running` report | table | older than 1 h | marked `Incomplete` on the next run |
| Provider cost per answer | U2 `provider.call` joined on operationRef | > the recorded estimate | the Ledger already pauses on overage |

Surfaces: the audit, the structured log, and `npm run ops -- status` (provider call cost lines from U2). No new dashboards.
