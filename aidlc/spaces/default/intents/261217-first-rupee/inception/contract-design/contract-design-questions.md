# Contract Design — Questions

## Sources

- [unit-of-work] `inception/units-generation/unit-of-work.md`
- [dependency] `inception/units-generation/unit-of-work-dependency.md`
- [components] `inception/domain-design/components.md`
- [requirements] `inception/requirements-analysis/requirements.md`

## Q1. [Architect] Which public/external API boundaries should the contract summary pin down?

- A. All externally consumed surfaces: public buyer web/referral/checkout/delivery routes (`/go`, `/go/[token]`, `/buy/[token]`, checkout, delivery download) owned by U6; provider webhooks (`/api/webhooks/*`, signed signature auth) owned by U6/U5; owner console BFF (`/api/console/*`, owner session + same-origin) owned by U2/U4/U6/U7; scheduler ingress `/api/daily-cycle/tick` (dedicated scheduler credential) owned by U9 with Foundation validation; and outbound provider boundaries via existing runtime seams (Razorpay, Instagram/Meta Graph, model provider ProviderHub)
- B. Only inter-unit boundaries; omit external/public APIs
- C. Only external/public APIs; omit inter-unit boundaries
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. All externally consumed surfaces: public buyer web/referral/checkout/delivery routes (`/go`, `/go/[token]`, `/buy/[token]`, checkout, delivery download) owned by U6; provider webhooks (`/api/webhooks/*`, signed signature auth) owned by U6/U5; owner console BFF (`/api/console/*`, owner session + same-origin) owned by U2/U4/U6/U7; scheduler ingress `/api/daily-cycle/tick` (dedicated scheduler credential) owned by U9 with Foundation validation; and outbound provider boundaries via existing runtime seams (Razorpay, Instagram/Meta Graph, model provider ProviderHub) (2026-12-18T09:58:00Z)

## Q2. [Architect] Which integration mechanism should each boundary use?

- A. Match the existing modular monolith: inter-unit boundaries use typed module/service function calls documented as shared-schema/TypeScript-style contract blocks; public buyer/console/webhook/scheduler HTTP boundaries use OpenAPI-style blocks; async fact/outbox flows and webhooks use AsyncAPI-style blocks; no new network boundary, gRPC or message broker inside the app
- B. Use REST/HTTP for every inter-unit boundary
- C. Use async events for every inter-unit boundary
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Match the existing modular monolith: inter-unit boundaries use typed module/service function calls documented as shared-schema/TypeScript-style contract blocks; public buyer/console/webhook/scheduler HTTP boundaries use OpenAPI-style blocks; async fact/outbox flows and webhooks use AsyncAPI-style blocks; no new network boundary, gRPC or message broker inside the app (2026-12-18T09:58:00Z)

## Q3. [Architect] Who owns each contract spec?

- A. Provider unit owns each contract spec (the upstream unit whose code/data crosses the boundary, consistent with components.md entity ownership); consumer units treat it as read-only and request changes through the provider; the contract summary table records Owner per boundary
- B. Consumer unit owns each contract spec
- C. Shared committee ownership with no single owner
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Provider unit owns each contract spec (the upstream unit whose code/data crosses the boundary, consistent with components.md entity ownership); consumer units treat it as read-only and request changes through the provider; the contract summary table records Owner per boundary (2026-12-18T09:58:00Z)

## Q4. [Architect] What versioning and breaking-change policy should apply?

- A. v1 internal contracts are additive-only: consumers ignore unknown fields, new optional fields may be added, removing/renaming/retyping a field is a breaking change requiring coordinated provider+consumer update, updated tests and a recorded decision; public webhook/scheduler routes keep stable paths and signature/credential verification; no breaking change without owner approval
- B. No versioning; breaking changes allowed at any time
- C. Version every contract with URL/version prefixes and support multiple versions in v1
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. v1 internal contracts are additive-only: consumers ignore unknown fields, new optional fields may be added, removing/renaming/retyping a field is breaking and requires coordinated provider+consumer update, updated tests and a recorded decision; public webhook/scheduler routes keep stable paths and signature/credential verification; no breaking change without owner approval (2026-12-18T09:58:00Z)

## Q5. [Architect] What error, timeout and retry behaviour should contracts specify?

- A. Use existing closed error codes + plain owner sentences (`Result<T, Failure>`) for sync calls; bounded timeouts; idempotent retries only where safe (publish/payment idempotency keys, webhook event dedupe); fail closed on ambiguous/unreadable cap/pause/rule state (no model spend or external action); async outbox facts retry with backoff and dedupe; webhooks reject unsigned/invalid signatures safely; scheduler route rejects missing/invalid dedicated credential; no silent provider fallbacks; live external calls refused in tests
- B. Retry every failure indefinitely without idempotency or timeouts
- C. No retries or timeouts anywhere
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Use existing closed error codes + plain owner sentences (`Result<T, Failure>`) for sync calls; bounded timeouts; idempotent retries only where safe (publish/payment idempotency keys, webhook event dedupe); fail closed on ambiguous/unreadable cap/pause/rule state (no model spend or external action); async outbox facts retry with backoff and dedupe; webhooks reject unsigned/invalid signatures safely; scheduler route rejects missing/invalid dedicated credential; no silent provider fallbacks; live external calls refused in tests (2026-12-18T09:58:00Z)

## Consolidated Summary Confirmation

- Public/external boundaries (Q1): owner chose A — public buyer web/referral/checkout/delivery routes (U6), provider webhooks `/api/webhooks/*` (U6/U5), owner console BFF `/api/console/*` (U2/U4/U6/U7), scheduler ingress `/api/daily-cycle/tick` (U9 with Foundation validation), and outbound provider boundaries via existing runtime seams (Razorpay, Instagram/Meta Graph, model provider ProviderHub).
- Integration mechanisms (Q2): owner chose A — typed module/service function calls with shared-schema blocks for inter-unit boundaries; OpenAPI-style blocks for public HTTP surfaces; AsyncAPI-style blocks for async fact/outbox flows and webhooks; no new network boundary/gRPC/broker.
- Contract ownership (Q3): owner chose A — provider unit owns each contract spec; consumer units treat as read-only and request changes through provider; owner recorded per boundary.
- Versioning/breaking changes (Q4): owner chose A — v1 internal contracts additive-only (consumers ignore unknown fields; removing/renaming/retyping is breaking requiring coordinated update, tests and recorded decision); public webhook/scheduler routes stable paths/signature/credential; no breaking change without owner approval.
- Error/timeout/retry (Q5): owner chose A — closed error codes + plain owner sentences `Result<T, Failure>`, bounded timeouts, idempotent retries only where safe, fail closed on ambiguous/unreadable cap/pause/rule state, async outbox retry with backoff/dedupe, reject invalid webhook signatures and missing/invalid scheduler credential, no silent provider fallbacks, live calls refused in tests.

- Looks correct
- Request changes

[Answer]: Looks correct
