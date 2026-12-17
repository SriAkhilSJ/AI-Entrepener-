# Monitoring Design — U2 Runtime

## Signals

| Signal | Source | Threshold | Action |
|---|---|---|---|
| `money.exception` | structured log | any | red line in `ops`; blocks new reservations |
| `money.overage` | structured log | any | project pauses; owner acknowledges |
| `provider.call` failure rate | structured log | > 20% in 15 minutes | warn; the run degrades visibly |
| Reserve or settle latency | log | p95 > 500 ms | warn with cap remainders |
| Reconciliation backlog | `operation` count | > 100 dispatched for 24 h | warn in `ops` |
| Storage bytes | Supabase usage | 80% of 1 GB | warn (retention is C15's in U9) |

## Surfaces

- `npm run ops -- status` prints caps, open exceptions and the last 20 provider calls with actual cost.
- The console's Project screen shows spend and remaining cap (U8).
- The uptime monitor (U9) covers process liveness, not the money path; the money path is checked by the audit and the ops command.

## What is not monitored here

Business outcomes (reach, sales, ROI) are U7's. U2 monitors the machine that spends money.
