# NFR Design — Logical Components (u1-loop-skeleton)

## Sources

- [nfr-requirements] `construction/u1-loop-skeleton/nfr-requirements/` (all six artifacts)
- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md`

## Logical component inventory

U1 introduces **no new logical components, service boundaries, failure domains, blast radius mapping, component isolation strategy or shared resource identification**. It exercises the existing component boundaries through typed contracts and stubbed seams.

| Existing component | Boundary exercised by U1 | NFR patterns applied (inherited) |
|---|---|---|
| Foundation | Owner session, same-origin, project scope, audit, secrets, permission-mode check, scheduler credential validation boundary | AuthN/AuthZ, secret redaction, audit trail |
| Runtime | Ledger money gate, cap/pause state, ProviderHub, jobs, media, reconciliation | Fail-closed caps, integer paise, stubbed providers |
| Brain | Research/strategy/decision contracts | Sourced research, no fabrication |
| ContentStudio | Proposal lifecycle, self-evaluation, approval, referral code, draft limits | Rule checks, fail closed |
| InstagramChannel | Publish idempotency/reconciliation, insights permission, webhook dedupe, token deletion trigger | Idempotency, fail closed, no fabrication |
| Commerce | Offer/product-file/checkout/payment/delivery/privacy/evidence contracts | Idempotent webhooks, private delivery, retention |
| Learning | Metrics projection, suggestion slot, verdict contracts | "not yet measured", no fabrication |
| Console | Setup gate, Queue filters, permission cards, Dashboard cap banner | Accessibility, fail-closed copy |
| Operations | Backup/readiness, scheduler ingress contract | Free-tier ops |
| DailyCycleOrchestrator | Daily run preflight, insights/suggestion/verdict/draft limits | Fail closed, no auto-publish |

## Summary

No new logical infrastructure components. NFR patterns (caching, circuit breakers, bulkheads, scaling, failover, new observability) are not added in U1; they remain with the owning units (U2–U9) and are exercised only through their existing contracts and stubbed seams.