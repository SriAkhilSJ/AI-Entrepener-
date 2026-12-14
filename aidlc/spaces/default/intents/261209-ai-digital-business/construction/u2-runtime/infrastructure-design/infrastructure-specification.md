# Infrastructure Specification — U2 Runtime

Derived from `nfr-design/reliability-design.md`, `scalability-design.md`, `security-design.md`, `performance-design.md`, `observability-design.md`, `logical-components.md`, `functional-design/functional-spec.md`, `inception/domain-design/components.md` (AgentRuntime, ProviderHub, Ledger, MediaStore) and `inception/contract-design/contract-summary.md` (C4–C7).

## What U2 adds to the deployment

- **No new service.** Jobs, caps, reservations and operations live in the same Postgres; media bytes live in Supabase Storage. There is no Redis, no queue service and no paid job runner.
- **Storage:** one private bucket; keys `projects/<projectId>/<kind>/<mediaId>`; no public read; signed delivery links only.
- **Scheduling:** Vercel Hobby allows two cron invocations per day, so the reconciliation sweep runs on a daily cron **and** opportunistically at the start of a job tick and after every 100th request. The daily cron is the backstop, not the only path.

## Environment

| Variable | Purpose |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | storage access, server-only |
| `PROVIDER_<NAME>_KEY` | never read directly; the key is stored in U1's `Secret` and read through `SecretStore` |
| `MODEL_LIVE`, `INSTAGRAM_LIVE` | default `0`; a live provider call in a test is a defect |
| `DATA_KEY_V1` | U1's secret key, reused to encrypt provider keys |

## Failure and recovery

- **Process death mid-call:** the `operation` row is `dispatched`, reconciliation closes it.
- **Provider outage:** calls fail typed; nothing is booked until a settle or an exception.
- **Database paused (free tier):** reserve and settle return `StoreUnavailable`; the console shows an error state; nothing half-applies.
- **Storage outage:** media put fails before the row is written; no orphan row.

## Cost

No paid service. Provider spend is the only variable cost and it is bounded by the Ledger, not by the hosting plan.
