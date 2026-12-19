# Infrastructure Design — Infrastructure Specification (u2-foundation-security-console)

## Sources

- [nfr-design] `construction/u2-foundation-security-console/nfr-design/` (all six artifacts)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md`
- [practices] `inception/practices-discovery/team-practices.md` (Deployment)

## Deployment

| Facet | Choice | Rationale |
|---|---|---|
| Compute model | Existing Next.js 15 monolith (Node.js 22) on Render free web service | No new service/container/serverless/worker for U2 |
| Networking topology | Existing ingress/egress only; no new VPC, subnet, NAT gateway, load balancer or CDN | U2 adds no network boundary; middleware PUBLIC_API exemption updated in code (not infra) |
| Storage strategy | Existing PostgreSQL (prod) / PGlite (tests) via Drizzle; no new database, cache or object store | U2 introduces permission-mode entities (new tables) but no new infra |
| Environments | Existing dev/test (PGlite) and production (Render free) plus Vercel Hobby previews | Environment parity preserved; no new environment |
| IaC approach | Existing repo configuration and Render dashboard config | No new IaC |
| Resource sizing | Existing Render free tier (sleeps when idle); external free uptime monitor hits `/api/health` every 10 minutes | No paid hosting or recurring fees |

## Infrastructure Services

| Service | Role | Configuration | Notes |
|---|---|---|---|
| Render free web service | compute (production) | Existing free tier, Node 22, Postgres connection string | No change for U2 |
| Vercel Hobby | compute (previews) | Existing preview environment | No change for U2 |
| PostgreSQL / PGlite | database | Existing handle (prod pool max 4, statement_timeout 5s; PGlite in tests/e2e) | Permission-mode tables added via Drizzle migration (code, not infra) |
| GitHub Actions artifacts | object store (backups) | Existing daily encrypted backup, missed-backup watch, weekly restore drill | No change for U2 |
| External free uptime monitor | monitoring | Hits `/api/health` every 10 minutes | Owner-configured; no code change |

## Shared Infrastructure

No new shared resources are introduced by U2. Existing shared resources (database handle, audit writer, secret store, media store, job runner, ledger) remain owned by Foundation and Runtime and are reused by U2's permission-mode and cap/pause implementation.

## Summary

U2 ships in the existing Next.js 15 monolith on the existing free-tier deployment. No new infrastructure services, networking, storage, environments or IaC are added. U2 adds permission-mode and cap/pause database tables via Drizzle migrations (code, not infra). All NFR posture inherited unchanged.