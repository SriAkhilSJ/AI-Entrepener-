# NFR Design — Questions (u1-loop-skeleton)

## Sources

- [nfr-requirements] `construction/u1-loop-skeleton/nfr-requirements/` (performance, security, scalability, reliability, observability, tech-stack)
- [functional-spec] `construction/u1-loop-skeleton/functional-design/functional-spec.md`
- [contracts] `inception/contract-design/contract-summary.md`
- [components] `inception/domain-design/components.md`

## Q1. [Architect] What resilience patterns should the skeleton design use?

- A. Reuse existing fail-closed boundaries (cap/pause treated as paused; unreadable state blocks actions) and stubbed external seams; no new circuit breakers, bulkheads, retries, failover or resilience patterns in U1 (those remain with owning units).
- B. Add new resilience patterns (circuit breakers, bulkheads, fallbacks) specific to U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing fail-closed boundaries (cap/pause treated as paused; unreadable state blocks actions) and stubbed external seams; no new circuit breakers, bulkheads, retries, failover or resilience patterns in U1 (those remain with owning units). (2026-12-18T15:10:00Z)

## Q2. [Architect] What scalability patterns should the skeleton design use?

- A. Reuse the existing monolith/DB handle and job runner; no horizontal/vertical scaling, partitioning, queue-based decoupling or stateless design changes in U1.
- B. Add new scaling patterns specific to U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse the existing monolith/DB handle and job runner; no horizontal/vertical scaling, partitioning, queue-based decoupling or stateless design changes in U1. (2026-12-18T15:10:00Z)

## Q3. [Architect] What performance optimization should the skeleton design use?

- A. Reuse existing performance posture (console JS budget ≤180 KB gzipped, p95 navigation gate, existing query patterns); no new caching, pooling, async processing, CDN or lazy-loading changes in U1.
- B. Add new performance optimizations specific to U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing performance posture (console JS budget ≤180 KB gzipped, p95 navigation gate, existing query patterns); no new caching, pooling, async processing, CDN or lazy-loading changes in U1. (2026-12-18T15:10:00Z)

## Q4. [Architect] What security approach should the skeleton design use?

- A. Reuse existing security architecture (owner session, same-origin, provider signature, scheduler credential, secret redaction, audit without secrets, fail-closed cap/pause); no new authentication/authorization/encryption/input-validation controls in U1.
- B. Add new security controls specific to U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing security architecture (owner session, same-origin, provider signature, scheduler credential, secret redaction, audit without secrets, fail-closed cap/pause); no new authentication/authorization/encryption/input-validation controls in U1. (2026-12-18T15:10:00Z)

## Q5. [Architect] What observability approach should the skeleton design use?

- A. Reuse existing observability (redacting structured logger, append-only audit, /api/health and /api/ready, CI console timing/budget); no new metrics, logging, tracing, alerting or dashboards for U1.
- B. Add new observability controls specific to U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Reuse existing observability (redacting structured logger, append-only audit, /api/health and /api/ready, CI console timing/budget); no new metrics, logging, tracing, alerting or dashboards for U1. (2026-12-18T15:10:00Z)

## Q6. [Architect] What logical component boundaries should the skeleton design specify?

- A. No new logical components: U1 exercises existing component boundaries (Foundation, Runtime, Brain, ContentStudio, InstagramChannel, Commerce, Learning, Console, Operations, DailyCycleOrchestrator) via contracts; no new service isolation or failure-domain changes.
- B. Add new logical components/isolation boundaries for U1.
- C. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. No new logical components: U1 exercises existing component boundaries (Foundation, Runtime, Brain, ContentStudio, InstagramChannel, Commerce, Learning, Console, Operations, DailyCycleOrchestrator) via contracts; no new service isolation or failure-domain changes. (2026-12-18T15:10:00Z)

## Consolidated Summary Confirmation

- Q1 A — Reuse existing fail-closed boundaries and stubbed external seams; no new resilience patterns in U1.
- Q2 A — Reuse existing monolith/DB handle and job runner; no new scaling patterns in U1.
- Q3 A — Reuse existing performance posture; no new caching/pooling/async/CDN/lazy-loading changes in U1.
- Q4 A — Reuse existing security architecture; no new authentication/authorization/encryption/input-validation controls in U1.
- Q5 A — Reuse existing observability; no new metrics/logging/tracing/alerting/dashboards for U1.
- Q6 A — No new logical components; U1 exercises existing component boundaries via contracts; no new service isolation or failure-domain changes.

- Looks correct
- Request changes

[Answer]: Looks correct
