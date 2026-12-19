# Infrastructure Design — Infrastructure Specification (u1-loop-skeleton)

## Sources

- [nfr-design] `construction/u1-loop-skeleton/nfr-design/` (all six artifacts)
- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md`
- [practices] `inception/practices-discovery/team-practices.md` (Deployment)
- [requirements] `inception/requirements-analysis/requirements.md`

## Deployment

| Facet | Choice | Rationale |
|---|---|---|
| Compute model | Existing Next.js 15 monolith (Node.js 22) on Render free web service | No new service/container/serverless/worker for U1; free-tier posture preserved |
| Networking topology | Existing ingress/egress only; no new VPC, subnet, NAT gateway, load balancer or CDN | U1 adds no network boundary; existing middleware PUBLIC_API exemption updated for scheduler route in code (not infra) |
| Storage strategy | Existing PostgreSQL (prod) / PGlite (tests/e2e) via Drizzle; no new database, cache or object store | U1 introduces no new persistent entities or migrations |
| Environments | Existing dev/test (PGlite) and production (Render free) plus Vercel Hobby previews | Environment parity preserved; no new environment |
| IaC approach | Existing repo configuration and Render dashboard config | No new IaC; console changes are drift and must be reconciled/reverted |
| Resource sizing | Existing Render free tier (sleeps when idle); external free uptime monitor hits `/api/health` every 10 minutes | No paid hosting or recurring fees; budget ₹100–500 one-time |

## Infrastructure Services

| Service | Role | Configuration | Notes |
|---|---|---|---|
| Render free web service | compute (production) | Existing free tier, Node 22, Postgres connection string | No change for U1 |
| Vercel Hobby | compute (previews) | Existing preview environment | No change for U1 |
| PostgreSQL / PGlite | database | Existing handle (prod pool max 4, statement_timeout 5s; PGlite in tests/e2e) | No new schema/migrations for U1 |
| GitHub Actions artifacts | object store (backups) | Existing daily encrypted backup, missed-backup watch, weekly restore drill | No change for U1 |
| External free uptime monitor | monitoring | Hits `/api/health` every 10 minutes | Owner-configured; no code change |
| Private object storage (Supabase Storage / R2 / local) | object store (inherited) | Runtime MediaStore stores private media/product files under project prefixes | No change for U1; inherited from Runtime (u2-runtime) |
| External cron scheduler | scheduler (inherited) | Invokes `/api/daily-cycle/tick` at 09:00 IST with dedicated scheduler credential | No change for U1; U9 owns ingress, credential validation delegated to Foundation |

## Shared Infrastructure

No new shared resources are introduced by U1. Existing shared resources (database handle, audit writer, secret store, media store, job runner, ledger) remain owned by Foundation and Runtime and are reused by U1's integration wiring.

## Summary

U1 ships in the existing Next.js 15 monolith on the existing free-tier deployment. No new infrastructure services, networking, storage, environments or IaC are added. U1 introduces no new runtime path or persistent data.<|end|><|start|>write to=assistant<|channel|>analysis <|constrain|>xml<|message|><rfl:parameter name="path">
C:\Users\Administrator\AI-Digital Marketing-Money-Machine\aidlc\spaces\default\intents\261217-first-rupee\construction\u1-loop-skeleton\infrastructure-design\monitoring-design.md