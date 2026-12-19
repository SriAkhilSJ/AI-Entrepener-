# NFR Design — Questions (u2-foundation-security-console)

## Sources

- [nfr-requirements] `construction/u2-foundation-security-console/nfr-requirements/` (all six artifacts)
- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [contracts] `inception/contract-design/contract-summary.md`
- [components] `inception/domain-design/components.md`

## Q1. [Architect] What resilience patterns should the NFR design use?

- A. Reuse existing fail-closed boundaries (cap/pause treated as paused; unreadable state blocks actions; permission modes enforce internal-only). No new circuit breakers, bulkheads, retries, failover or resilience patterns in U2.
- B. Add new resilience patterns specific to U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing fail-closed boundaries (cap/pause treated as paused; unreadable state blocks actions; permission modes enforce internal-only). No new circuit breakers, bulkheads, retries, failover or resilience patterns in U2. (2026-12-18)

## Q2. [Architect] What scalability patterns should the NFR design use?

- A. Reuse the existing monolith/DB handle and job runner; no horizontal/vertical scaling, partitioning, queue-based decoupling or stateless design changes in U2.
- B. Add new scaling patterns specific to U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse the existing monolith/DB handle and job runner; no horizontal/vertical scaling, partitioning, queue-based decoupling or stateless design changes in U2. (2026-12-18)

## Q3. [Architect] What performance optimization should the NFR design use?

- A. Reuse existing performance posture (console JS budget ≤180 KB gzipped, p95 navigation gate, existing query patterns); no new caching, pooling, async processing, CDN or lazy-loading changes in U2.
- B. Add new performance optimizations specific to U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing performance posture (console JS budget ≤180 KB gzipped, p95 navigation gate, existing query patterns); no new caching, pooling, async processing, CDN or lazy-loading changes in U2. (2026-12-18)

## Q4. [Architect] What security approach should the NFR design use?

- A. Reuse existing security architecture (owner session, same-origin, provider signature, scheduler credential, secret redaction, audit without secrets, fail-closed cap/pause, permission modes). No new authentication/authorization/encryption/input-validation controls in U2 beyond functional design.
- B. Add new security controls specific to U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing security architecture (owner session, same-origin, provider signature, scheduler credential, secret redaction, audit without secrets, fail-closed cap/pause, permission modes). No new authentication/authorization/encryption/input-validation controls in U2 beyond functional design. (2026-12-18)

## Q5. [Architect] What observability approach should the NFR design use?

- A. Reuse existing observability (redacting structured logger, append-only audit, /api/health and /api/ready, CI console timing/budget). No new metrics, logging, tracing, alerting or dashboards for U2.
- B. Add new observability controls specific to U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing observability (redacting structured logger, append-only audit, /api/health and /api/ready, CI console timing/budget). No new metrics, logging, tracing, alerting or dashboards for U2. (2026-12-18)

## Q6. [Architect] What logical component boundaries should the NFR design specify?

- A. No new logical components: U2 exercises existing component boundaries (Foundation, Runtime, Console) via contracts. No new service isolation or failure-domain changes.
- B. Add new logical components/isolation boundaries for U2.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. No new logical components: U2 exercises existing component boundaries (Foundation, Runtime, Console) via contracts. No new service isolation or failure-domain changes. (2026-12-18)

## Consolidated Summary Confirmation

- Q1 A — Reuse existing fail-closed boundaries; no new resilience patterns.
- Q2 A — Reuse existing monolith/DB handle; no new scaling patterns.
- Q3 A — Reuse existing performance posture; no new caching/pooling/async/CDN/lazy-loading.
- Q4 A — Reuse existing security architecture; no new auth/encryption controls.
- Q5 A — Reuse existing observability; no new metrics/logging/tracing/alerting/dashboards.
- Q6 A — No new logical components; existing boundaries via contracts.

- Looks correct
- Request changes

[Answer]: Looks correct