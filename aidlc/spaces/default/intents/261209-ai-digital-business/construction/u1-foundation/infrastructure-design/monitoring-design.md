# Monitoring Design — U1 Foundation

## Signals U1 produces

| Signal | Source | Threshold | Action |
|---|---|---|---|
| `auth.failed` rate | structured log | > 20 in 5 minutes | warn; > 5/min from one address is already rate-limited |
| `store.unavailable` | structured log | any occurrence | alert the owner in the console; investigate the free-tier pause |
| `secret.decrypt_failed` | structured log | any occurrence | alert; indicates a key-version mismatch after rotation |
| Audit write failure | transaction rollback | any occurrence | the mutation is refused; surfaces as a failed action, not a silent gap |
| Sign-in latency | timing log | p95 > 500 ms warm | regression in NFR1.1 |

## Surfaces

- **Host logs** (Vercel/Render) carry the structured JSON lines; the free tiers retain a short window, which is why the audit table, not the log, is the durable record.
- **Supabase logs** carry query errors and pooler refusals.
- **Readiness:** `/api/health` and `/api/ready` are owned by U9; U1 exposes `checkStore()` for them. U1 serves no health route itself.
- **Owner-facing:** the audit list in the console is the first place to look; it answers who changed what.

## Alerting on the free tier

- One free uptime monitor polls `/api/ready` every 5 minutes and emails the owner after 3 consecutive failures.
- Database size at 80% of 500 MB and storage at 80% of 1 GB raise a console warning; there is no paid alerting service.
- No PagerDuty, no paid APM, no paid log drain. The constraint is the ₹500 budget, stated in the team's rules.

## What is deliberately not monitored

Business outcomes (sales, reach, spend) are not infrastructure signals — U7's projection and the console own them. U1 monitors only "is the tenancy root healthy and are its writes landing".
