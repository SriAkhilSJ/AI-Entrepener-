# Contract Design — Questions

## Sources

- [units] `inception/units-generation/unit-of-work.md` — 9 units, kinds
- [dag] `inception/units-generation/unit-of-work-dependency.md` — the edges are the contract list
- [components] `inception/domain-design/components.md` — 18 components, entity ownership
- [requirements] `inception/requirements-analysis/requirements.md` — FR/NFR, AT1–AT38

## Q1. [Architect] What is the integration mechanism between units?

- A. In-process TypeScript module interfaces against one shared Postgres schema; no HTTP between units
- B. HTTP/REST between units inside the monolith
- C. Event bus only
- X. Other (please specify)

[Answer]: A. One deployable; a boundary is a typed interface plus an owned table, and only the owning unit writes its tables.

## Q2. [Architect] How does `projectId` cross every boundary?

- A. Every command, query, job payload and event carries an explicit `projectId`; the repository refuses a call without one; `MediaStore` keys are `projects/<projectId>/...`; a webhook resolves its project from the provider reference before writing
- B. A UI filter only
- C. An ambient "current project" with no argument
- X. Other (please specify)

[Answer]: A. Explicit argument, enforced in the repository; an absent scope is a thrown error and a test failure (AT32). No ambient context that a background job could inherit wrongly.

## Q3. [Architect] What is the money contract?

- A. `Ledger.reserve(projectId, estimate, operationRef)` → reservation id or `CapReached`; `settle(id, actual)`; `release(id)`; idempotent on `operationRef`; the portfolio lifetime total and the per-project daily total are checked and decremented in one transaction
- B. Check the budget, then call the provider, then record the cost
- C. Reserve per provider call with no idempotency
- X. Other (please specify)

[Answer]: A. Atomic reserve-then-call, idempotent on `operationRef`, `CapReached` returns the three choices (wait / one audited over-cap / raise the cap). Settlement may never exceed the reservation without a second reserve.

## Q4. [Architect] What is the approval contract, and what authorizes a public action?

- A. `ReviewItem` carries `contentHash`; an approval binds that exact hash; publishing takes the approval id and the hash, and the caller re-verifies both; any edit produces a new hash and the item returns to Waiting; the authorization is single-use per (approvalId, contentHash)
- B. Approve an item, then publish whatever is current
- C. Publishing checks "approved" as a boolean
- X. Other (please specify)

[Answer]: A. Hash-bound and single-use; a stale hash is refused, and an approval for a superseded version cannot publish. Re-approval is the only path forward.

## Q5. [Architect] What is the ProviderHub contract?

- A. `complete(request)` / `generate(request)` carry `capability`, `projectId`, `qualityTarget`, `costCeiling`, `operationRef`; the response carries `provider`, `model`, `qualityEvidence`, `costActual`, `usage`; failures are typed (`ProviderUnavailable`, `CapReached`, `QualityBelowTarget`); no silent fallback to a lower-quality provider
- B. A generic `call(prompt)` with a provider string
- C. Fallback to the cheapest provider on any error
- X. Other (please specify)

[Answer]: A. Typed failures, provider and model recorded on every call, quality evidence returned, and a cheaper provider only on an equal-or-higher score. A failure surfaces to the calling unit, which decides; the hub never degrades silently.

## Q6. [Architect] What is the media contract?

- A. `MediaStore.put(projectId, kind, bytes, meta)` → `mediaId`; `get(projectId, mediaId)` → stream + meta; `delete(projectId, mediaId)`; `deliveryLink(projectId, mediaId, {expiresIn, maxDownloads})`; keys are project-scoped; a link expires after 7 days and 5 downloads
- B. Public URLs with no expiry
- C. Store bytes in a unit's own table
- X. Other (please specify)

[Answer]: A. Project-scoped keys, one owner, explicit expiry and download cap; no public bucket and no cross-project read.

## Q7. [Architect] What are the Instagram and webhook contracts?

- A. Outbound: typed `publish`, `fetchInsights`, `fetchComments`, `sendDmDraft` results with provider ids; inbound webhooks verify the signature, resolve the project from the provider reference, and are idempotent on the provider event id (replay creates nothing new)
- B. Inbound webhooks trusted without verification
- C. Poll only, no webhooks
- X. Other (please specify)

[Answer]: A. Signature verified before parsing, project resolved before writing, idempotent on the provider event id; a replayed delivery cannot create a second sale or a second publication.

## Q8. [Architect] What is the metrics and learning contract?

- A. `MetricsPort.recordFact(projectId, kind, payload, factId)` idempotent on `factId`; `readMetrics(projectId, range)` returns a projection with `asOf`; the projection is eventually consistent and says so; `DecisionRecord` is read by U7 only
- B. U7 queries each source table directly
- C. Metrics are computed on demand from raw tables
- X. Other (please specify)

[Answer]: A. Facts are idempotent, the projection carries `asOf`, and "not measured yet" is an explicit state rather than a zero.

## Q9. [Architect] What is the external API surface?

- A. None public: the console is the only external surface, owner-only and session-authenticated; Instagram and the payment provider are outbound calls, with inbound webhooks as the only unauthenticated endpoints (signature-verified)
- B. A public REST API for third parties
- C. A public read-only status endpoint
- X. Other (please specify)

[Answer]: A. No public API in version one. Webhooks are the only inbound surface and are signature-verified.

## Q10. [Architect] How are contracts versioned, and what is the error envelope?

- A. Interfaces are versioned in code (`v1` types); additive changes only (consumers ignore unknown fields); a breaking change needs a new version and both sides updated in the same pull request; one `ErrorEnvelope {code, message, retryable, details}` across units; every boundary has a timeout and a bounded retry with jitter, and no retry on a non-retryable code
- B. No versioning, change freely
- C. Errors as bare strings
- X. Other (please specify)

[Answer]: A. Additive-only, explicit versioning, one error envelope, timeouts and bounded retries with jitter.

## Contract Plan Approval

- Approve Plan
- Revise Plan

[Answer]: Approve Plan — 14 contracts over 9 units, mechanism split: 13 in-process typed interfaces over owned tables, 1 inbound webhook surface (Instagram + payment), 0 public APIs.

## Consolidated Summary Confirmation

- **Contracts:** 16 — 11 between units, 3 outbound external (Instagram, payment, hosting/database), 2 inbound external (webhooks, health); 0 public business APIs.
- **U9:** no business contract and no runtime caller; C15 backup/restore and C16 health/readiness are its only boundaries.
- **Lifecycle:** `Not Started, Initializing, Active, Working, Waiting for Approval, Waiting for Trigger, Paused, Error` — exact FR1.3 vocabulary.
- **Autonomy:** `Advisory, Assisted, Autonomous`; autonomy never relaxes the approval rule.
- **Money:** one gate; **reserve → dispatch → settle or release**; no dispatch without a reservation; the actual is always recorded, even above 1.5×; `OVERAGE` and `HARD_LIMIT_BREACH` audit events; billable operations and autonomy pause until the owner acknowledges; the ceiling is enforced before dispatch.
- **Financial authorization:** checkout needs `sell` authorization on the listing; refund needs `refund` authorization on the sale.
- **Approval binding:** exact tuple `(projectId, approvalId, contentHash, action, subjectId, version)`; single-use; 15 minutes; stale or mismatched is refused.
- **Instagram:** intent row before the call, `operationRef`, reconciliation over 10 minutes, one controlled retry — no duplicate post or message.
- **Quality:** no silent downgrade; an override needs an owner-authorized `quality_override`.
- **Media:** project-scoped keys; delivery links 7 days / 5 downloads.
- **Events:** signature verified before parsing; idempotent on the provider event id.
- **Versioning:** additive only; breaking change needs `v2` and both sides in one pull request; v1.0 freezes on approval.
- **Open product defaults:** rolling 7-day analysis window; DM replies always approved; 7-day refund window.

- Looks correct
- Request changes

[Answer]: Looks correct
