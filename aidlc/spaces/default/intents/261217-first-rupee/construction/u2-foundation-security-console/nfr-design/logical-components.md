# NFR Design — Logical Components (u2-foundation-security-console)

## Sources

- [nfr-requirements] `construction/u2-foundation-security-console/nfr-requirements/` (all six artifacts)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [components] `inception/domain-design/components.md`

## Logical component inventory

U2 introduces **no new logical components, service boundaries, failure domains, blast radius mapping, component isolation strategy or shared resource identification**. It exercises the existing component boundaries through typed contracts.

| Existing component | Boundary exercised by U2 | NFR patterns applied (inherited) |
|---|---|---|
| Foundation | Owner session, same-origin, project scope, audit, secrets, permission-mode check, scheduler credential validation boundary | AuthN/AuthZ, secret redaction, audit trail, permission enforcement |
| Runtime | Ledger money gate, cap/pause state, ProviderHub, jobs, media, reconciliation | Fail-closed caps, integer paise, stubbed providers |
| Console | Setup gate, Queue filters, permission cards, Dashboard cap banner, Settings | Accessibility, fail-closed copy, permission mode UI |

## Summary

No new logical infrastructure components. NFR patterns (caching, circuit breakers, bulkheads, scaling, failover, new observability) are not added in U2; they remain with the owning units and are exercised only through their existing contracts.