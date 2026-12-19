# Contract Design — Contract Summary

## Sources

- [unit-of-work] `inception/units-generation/unit-of-work.md` (U1–U9)
- [dependency] `inception/units-generation/unit-of-work-dependency.md` (21 inter-unit edges)
- [components] `inception/domain-design/components.md` (components, entities, ownership)
- [requirements] `inception/requirements-analysis/requirements.md` (FR1–FR9, NFR1–NFR7)
- [questions] `inception/contract-design/contract-design-questions.md` (Q1–Q5 all answered A, summary confirmed)

## Contract overview

The system is one shared Next.js 15 monolith deployable. Inter-unit boundaries are typed module/service contracts inside the monolith (documented as shared-schema blocks); public/external boundaries are HTTP/JSON, OpenAPI-style for buyer/console/scheduler routes, AsyncAPI-style for webhooks and async fact flows. U1 (`u1-loop-skeleton`) has no dependency edges and owns only integration wiring/fixtures/contract tests internal to its own slice; it is not a provider or consumer boundary here.

- **Provider owns each spec** (Q3 A): the upstream unit whose code or data crosses the boundary owns the contract; consumers treat it as read-only and request changes through the provider.
- **v1 additive-only** (Q4 A): consumers ignore unknown fields; removing/renaming/retyping a field is breaking and requires coordinated provider+consumer update, updated tests and a recorded decision; no breaking change without owner approval; webhook/scheduler paths remain stable with signature/credential verification.
- **Errors/timeouts/retries** (Q5 A): sync calls return `Result<T, Failure>` with existing closed error codes and plain owner sentences; bounded timeouts; idempotent retries only where safe; fail closed on ambiguous/unreadable cap/pause/rule state; async outbox facts retry with backoff and dedupe; unsigned/invalid webhooks and missing/invalid scheduler credentials are rejected safely; no silent provider fallbacks; live external calls refused in tests.

### Ownership resolution — Offer and ProductFileVersion

The approved Units Generation decomposition places Offer acceptance/publication state (`Offer` Published/Unpublished, Publish Offer & Activate Checkout / Unpublish Offer & Disable Checkout commands) and `ProductFileVersion` metadata/approval in **U3 u3-research-offer-studio**, while U6 u6-commerce-referral-delivery-evidence owns checkout, payment, delivery and first-rupee evidence and consumes U3's contracts. Domain Design `components.md` and ADR-002/ADR-003 have been updated to record the same ownership resolution (the Commerce bounded context's Offer/ProductFileVersion implementation is owned by unit U3, while unit U6 owns checkout/payment/delivery/evidence); Units Generation already assigns U3/U6 accordingly. One authoritative owner: **U3 for Offer/ProductFileVersion, U6 for checkout/payment/delivery/evidence**.

## Contracts table

| # | Provider Unit | Consumer | Mechanism | Owner |
|---|---|---|---|---|
| C01 | U2 u2-foundation-security-console | U3 u3-research-offer-studio | shared-schema (typed module call) | U2 |
| C02 | U2 u2-foundation-security-console | U4 u4-content-referral-approval | shared-schema (typed module call) | U2 |
| C03 | U3 u3-research-offer-studio | U4 u4-content-referral-approval | shared-schema (typed module call) | U3 |
| C04 | U2 u2-foundation-security-console | U5 u5-instagram-publish-insights | shared-schema (typed module call) | U2 |
| C05 | U3 u3-research-offer-studio | U5 u5-instagram-publish-insights | shared-schema (typed module call) | U3 |
| C06 | U4 u4-content-referral-approval | U5 u5-instagram-publish-insights | shared-schema (typed module call) | U4 |
| C07 | U2 u2-foundation-security-console | U6 u6-commerce-referral-delivery-evidence | shared-schema (typed module call) | U2 |
| C08 | U3 u3-research-offer-studio | U6 u6-commerce-referral-delivery-evidence | shared-schema (typed module call) | U3 |
| C09 | U4 u4-content-referral-approval | U6 u6-commerce-referral-delivery-evidence | shared-schema (typed module call) | U4 |
| C10 | U5 u5-instagram-publish-insights | U6 u6-commerce-referral-delivery-evidence | shared-schema (typed entity read) | U5 |
| C11 | U7 u7-learning-playbook-suggestion-verdict | U6 u6-commerce-referral-delivery-evidence | shared-schema (read DTOs) + AsyncAPI event (fact intake) | U7 |
| C12 | U2 u2-foundation-security-console | U7 u7-learning-playbook-suggestion-verdict | shared-schema (typed module call) | U2 |
| C13 | U3 u3-research-offer-studio | U7 u7-learning-playbook-suggestion-verdict | shared-schema (typed module call) | U3 |
| C14 | U4 u4-content-referral-approval | U7 u7-learning-playbook-suggestion-verdict | shared-schema (typed module call) | U4 |
| C15 | U5 u5-instagram-publish-insights | U7 u7-learning-playbook-suggestion-verdict | AsyncAPI event/fact contract | U5 |
| C16 | U2 u2-foundation-security-console | U8 u8-daily-cycle-orchestrator | shared-schema (typed module call) | U2 |
| C17 | U4 u4-content-referral-approval | U8 u8-daily-cycle-orchestrator | shared-schema (typed module call) | U4 |
| C18 | U5 u5-instagram-publish-insights | U8 u8-daily-cycle-orchestrator | shared-schema (typed module call) | U5 |
| C19 | U7 u7-learning-playbook-suggestion-verdict | U8 u8-daily-cycle-orchestrator | shared-schema (typed module call) | U7 |
| C20 | U2 u2-foundation-security-console | U9 u9-scheduler-operations | shared-schema + HTTP route guard contract | U2 |
| C21 | U8 u8-daily-cycle-orchestrator | U9 u9-scheduler-operations | shared-schema (typed module call) | U8 |
| X00 | U2 u2-foundation-security-console | External: owner browser + console BFF provider groups | OpenAPI (shared guard contract for all `/api/console/*` groups) | U2 |
| X01 | U6 u6-commerce-referral-delivery-evidence | External: public buyer web | OpenAPI (HTTP pages + JSON APIs) | U6 |
| X02 | U6 u6-commerce-referral-delivery-evidence | External: Razorpay | OpenAPI (outbound) + AsyncAPI webhook (inbound) | U6 |
| X03 | U5 u5-instagram-publish-insights | External: Instagram / Meta Graph API | OpenAPI (outbound) + AsyncAPI webhook (inbound) | U5 |
| X04a | U2 u2-foundation-security-console | External: owner browser (console BFF settings routes) | OpenAPI (HTTP/JSON, owner session + same-origin) | U2 |
| X04b | U4 u4-content-referral-approval | External: owner browser (console BFF approvals routes) | OpenAPI (HTTP/JSON, owner session + same-origin) | U4 |
| X04c | U3 u3-research-offer-studio | External: owner browser (console BFF brain/offer/product-file routes) | OpenAPI (HTTP/JSON, owner session + same-origin) | U3 |
| X04d | U6 u6-commerce-referral-delivery-evidence | External: owner browser (console BFF evidence/delivery routes) | OpenAPI (HTTP/JSON, owner session + same-origin) | U6 |
| X04e | U7 u7-learning-playbook-suggestion-verdict | External: owner browser (console BFF learning/playbook/suggestion routes) | OpenAPI (HTTP/JSON, owner session + same-origin) | U7 |
| X04f | U5 u5-instagram-publish-insights | External: owner browser (console BFF Instagram connection routes) | OpenAPI (HTTP/JSON, owner session + same-origin) | U5 |
| X05 | U9 u9-scheduler-operations (credential validation delegated to U2) | External: scheduler/cron | OpenAPI (HTTP, dedicated scheduler credential) | U9 |
| X06 | U2 u2-foundation-security-console (Runtime ProviderHub) | External: model providers (OpenAI/OpenRouter/generic) | OpenAPI (outbound HTTP JSON through ProviderHub) | U2 |

## Inter-unit contract specs

### C01 — U2 Foundation → U3 Research/Offer/Studio

```yaml
kind: shared-schema
contract: C01-foundation-boundary
provider: U2 u2-foundation-security-console
consumer: U3 u3-research-offer-studio
version: v1
operations:
  checkPermission:
    request: { projectId: string, action: string, 'scope?': string }
    response: { allowed: boolean, mode: "none|ask|once|auto", 'requestId?': string, 'grantId?': string, 'expiresAt?': string }
    failures: [PERMISSION_BLOCKED, PERMISSION_REQUEST_REQUIRED, PERMISSION_EXPIRED, PROJECT_SCOPE_INVALID]
  requireOwnerSession:
    request: { sessionCookie: string }
    response: { ownerId: string, projectId: string }
    failures: [UNAUTHENTICATED, FORBIDDEN_ORIGIN]
  appendAudit:
    request: { projectId: string, actor: string, action: string, resource: string, timestamp: string, outcome: string }
    response: { auditEntryId: string }
errorEnvelope: { code: string, message: string, retryable: boolean }
timeoutMs: 2000
retry: none for writes; read idempotent
```

### C02 — U2 Foundation → U4 Content/Queue

```yaml
kind: shared-schema
contract: C02-foundation-queue-boundary
provider: U2 u2-foundation-security-console
consumer: U4 u4-content-referral-approval
version: v1
operations:
  checkPermission: { request: { projectId: string, action: "draft|self_evaluate|edit|request_draft", 'scope?': string }, response: { allowed: boolean, mode: "none|ask|once|auto", 'requestId?': string, 'grantId?': string, 'expiresAt?': string } }
  readSetupReadiness:
    request: { projectId: string }
    response: { setupComplete: boolean, permissionsCapsSaved: boolean, missingPrerequisite: string|null, setupSteps: [ { order: integer, label: string, status: "done|pending", where: string } ] }
  appendAudit: { request: { projectId: string, actor: "owner", action: string, resource: string, timestamp: string, outcome: string }, response: { auditEntryId: string } }
  requireOwnerSession: { request: { sessionCookie: string }, response: { ownerId: string, projectId: string } }
failures: [PERMISSION_BLOCKED, PERMISSION_REQUEST_REQUIRED, PERMISSION_EXPIRED, UNAUTHENTICATED, FORBIDDEN_ORIGIN, SETUP_INCOMPLETE]
constraints: audit entries never contain secrets/tokens; permission check fails closed; U4 Queue hides proposals and shows missingPrerequisite until setupComplete && permissionsCapsSaved && offer accepted (C03)
```

### C03 — U3 Commerce Offer acceptance → U4 Content

```yaml
kind: shared-schema
contract: C03-offer-acceptance-read
provider: U3 u3-research-offer-studio
consumer: U4 u4-content-referral-approval
version: v1
operation: readOfferAcceptance
request: { projectId: string }
response:
  offer:
    offerId: string
    accepted: boolean
    state: "Unpublished|Published"
    approvedFileVersionId: string|null
failures: [NO_ACCEPTED_OFFER, PROJECT_SCOPE_INVALID]
notes: U3 owns Offer acceptance/publication state (Published/Unpublished) and ProductFileVersion metadata/approval per approved Units Generation and updated Domain Design ownership resolution (components.md/ADR-002/ADR-003); U6 owns checkout/payment/delivery/evidence and consumes this contract; proposals may queue only when accepted=true; accepted offer may remain Unpublished; checkout gate requires Published + approved file (U6)
timeoutMs: 2000
```

### C04 — U2 Foundation → U5 Instagram

```yaml
kind: shared-schema
contract: C04-foundation-instagram-boundary
provider: U2 u2-foundation-security-console
consumer: U5 u5-instagram-publish-insights
version: v1
operations:
  checkPermission: { request: { projectId: string, action: "collect_insights|connect_instagram" }, response: { allowed: boolean, mode: "none|ask|once|auto", 'requestId?': string, 'grantId?': string, 'expiresAt?': string } }
  readSetupReadiness:
    request: { projectId: string }
    response: { setupComplete: boolean, permissionsCapsSaved: boolean, missingPrerequisite: string|null }
  getInstagramConnection: { request: { projectId: string }, response: { connectionId: string, status: "connected|disconnected|needs_reauthorisation", providerAccountId: string, permissions: [string] } }
  deleteInstagramToken: { request: { projectId: string, connectionId: string, reason: "disconnect|revoked" }, response: { deleted: boolean, confirmedAt: string } }
  appendAudit: { request: { projectId: string, actor: string, action: string, resource: string, timestamp: string, outcome: string }, response: { auditEntryId: string } }
failures: [PERMISSION_BLOCKED, PERMISSION_REQUEST_REQUIRED, PERMISSION_EXPIRED, PROJECT_SCOPE_INVALID, UNAUTHENTICATED, CONNECTION_NOT_FOUND, SETUP_INCOMPLETE]
constraints: deleteInstagramToken permanently deletes SecretRecord token and audits without token; permission checks fail closed and return the canonical permission-check shape; U5 pre-publish gate requires setupComplete && permissionsCapsSaved (offer accepted via C05; may stay Unpublished)
```

### C05 — U3 Commerce Offer acceptance → U5 Instagram

```yaml
kind: shared-schema
contract: C05-offer-accepted-publish-gate
provider: U3 u3-research-offer-studio
consumer: U5 u5-instagram-publish-insights
version: v1
operation: readOfferAcceptedForPublish
request: { projectId: string }
response: { accepted: boolean, state: "Unpublished|Published", offerId: string|null }
failures: [NO_ACCEPTED_OFFER, PROJECT_SCOPE_INVALID]
notes: U3 owns Offer acceptance/publication state and ProductFileVersion per approved Units Generation and updated Domain Design ownership resolution (components.md/ADR-002/ADR-003); U6 owns checkout/payment/delivery/evidence; live publish requires accepted=true; offer may remain Unpublished (Published not required for publishing)
timeoutMs: 2000
```

### C06 — U4 Content ApprovalGate/ReferralCode → U5 Instagram

```yaml
kind: shared-schema
contract: C06-content-publish-authorization
provider: U4 u4-content-referral-approval
consumer: U5 u5-instagram-publish-insights
version: v1
operations:
  getApprovedVersion: { request: { projectId: string, proposalId: string }, response: { version: string, contentHash: string, caption: string, mediaRefs: [string], referralCode: string, status: "Approved|Pending|Rejected" } }
  consumeAuthorization: { request: { authorizationId: string, proposalId: string, version: string, contentHash: string }, response: { consumedAt: string } }
  confirmPublished: { request: { proposalId: string, version: string, contentHash: string, platformPostId: string, publishedAt: string, operationKey: string }, response: { recorded: boolean } }
  reportPublishFailure: { request: { projectId: string, proposalId: string, version: string, contentHash: string, operationKey: string, failureCode: string, failureReason: string, attemptAt: string, uncertainOutcome: boolean }, response: { recorded: boolean, itemState: "Publish failed", retryAllowed: boolean, reconcileRequired: boolean } }
  createPublishRetryRequest: { request: { projectId: string, proposalId: string, version: string, contentHash: string, operationKey: string, ownerRequestedAt: string }, response: { retryRequestId: string, status: "Retry requested|Reconciliation pending|Manual review required", reconcileRequired: boolean } }
  getPendingPublishRetryRequest: { request: { projectId: string }, response: { state: "none|requested|reconciled|authorized", retryRequestId: string|null, proposalId: string|null, version: string|null, contentHash: string|null, operationKey: string|null, freshAuthorizationId: string|null } }
  recordPublishReconciliation: { request: { projectId: string, proposalId: string, operationKey: string, outcome: "confirmed_not_published|confirmed_published|still_uncertain", checkedAt: string }, response: { recorded: boolean, retryAllowed: boolean, freshAuthorizationId: string|null, itemState: "Publish failed|Published|Manual review" } }
failures: [NOT_APPROVED, VERSION_MISMATCH, HASH_MISMATCH, AUTHORIZATION_EXPIRED, AUTHORIZATION_ALREADY_CONSUMED, PUBLISH_FAILED, RETRY_BLOCKED_RECONCILIATION_REQUIRED, RETRY_REQUEST_NOT_FOUND]
timeoutMs: 5000
retryPolicy:
  reads: idempotent (getApprovedVersion, getPendingPublishRetryRequest)
  idempotentWrites: createPublishRetryRequest (idempotent by projectId+proposalId+operationKey), reportPublishFailure (idempotent by operationKey+failureCode), confirmPublished (idempotent by operationKey), recordPublishReconciliation (idempotent by operationKey+outcome)
  nonIdempotent: consumeAuthorization (single-use; never auto-retried; timeout/ambiguous outcome requires reconciliation before any retry)
constraints: "single-use 15-minute tuple-bound authorization; publish only exact approved version/hash; referral code embedded before approval; publish failure keeps item unpublished and U4 records plain failure reason + retry path (PublishFailureCard); owner retry path - X04b route calls U4 createPublishRetryRequest (U4 never calls U5); U5 job/tick reads getPendingPublishRetryRequest (U5 depends U4), reconciles uncertain outcome with U5's own Graph reconciliation, calls recordPublishReconciliation to report confirmed_not_published/confirmed_published/still_uncertain; U4 issues a fresh single-use authorization (freshAuthorizationId) ONLY when confirmed_not_published and owner retry requested; consumed authorization is NEVER reused on retry; confirmed_published marks Published and blocks retry; still_uncertain blocks retry for manual review; no blind republish; stable operationKey used across retries"
```

### C07 — U2 Foundation → U6 Commerce

```yaml
kind: shared-schema
contract: C07-foundation-commerce-boundary
provider: U2 u2-foundation-security-console
consumer: U6 u6-commerce-referral-delivery-evidence
version: v1
operations:
  requireOwnerSession: { request: { sessionCookie: string }, response: { ownerId: string, projectId: string } }
  checkPermission: { request: { projectId: string, action: string }, response: { allowed: boolean, mode: "none|ask|once|auto", 'requestId?': string, 'grantId?': string, 'expiresAt?': string } }
  readSetupReadiness:
    request: { projectId: string }
    response: { setupComplete: boolean, permissionsCapsSaved: boolean, missingPrerequisite: string|null, setupSteps: [ { order: integer, label: string, status: "done|pending", where: string } ] }
  readDashboardFoundationState:
    request: { projectId: string }
    response:
      capState: "none|daily_reached|lifetime_reached|unreadable"
      paused: boolean
      pauseReason: string|null
      dailyRemainingPaise: integer|null
      lifetimeRemainingPaise: integer|null
      spendUnknown: boolean
      setupComplete: boolean
      permissionsCapsSaved: boolean
      missingPrerequisite: string|null
      setupSteps: [ { order: integer, label: string, status: "done|pending", where: string } ]
  appendAudit: { request: { projectId: string, actor: string, action: string, resource: string, timestamp: string, outcome: string }, response: { auditEntryId: string } }
  verifyProviderSignatureBoundary: { request: { headers: object, rawBody: string }, response: { verified: boolean } }
failures: [UNAUTHENTICATED, FORBIDDEN_ORIGIN, INVALID_SIGNATURE, PERMISSION_BLOCKED, PERMISSION_REQUEST_REQUIRED, PERMISSION_EXPIRED, PROJECT_SCOPE_INVALID, CAP_STATE_UNREADABLE, SETUP_INCOMPLETE]
constraints: owner-originated console writes require owner session+same-origin; provider webhooks authenticate by provider signature; no secrets in audit/logs; unreadable cap/pause state treated as paused; checkout gate requires setupComplete && permissionsCapsSaved (offer Published + approved file via C08); Dashboard consumes readDashboardFoundationState, C10 listRecentPublications and C11 readLearningSummary/read30DayWindow
```

### C08 — U3 Commerce Offer/ProductFile → U6 Checkout

```yaml
kind: shared-schema
contract: C08-offer-checkout-gate
provider: U3 u3-research-offer-studio
consumer: U6 u6-commerce-referral-delivery-evidence
version: v1
operations:
  readOfferForCheckout: { request: { projectId: string, 'offerId?': string }, response: { offerId: string, title: string, pricePaise: integer, state: "Published|Unpublished", approvedFileVersionId: string|null, individuallyApproved: boolean } }
  readApprovedProductFileVersion: { request: { projectId: string, offerId: string }, response: { productFileVersionId: string, versionNumber: integer, mediaObjectRef: string, approvedAt: string } }
failures: [OFFER_NOT_PUBLISHED, NO_APPROVED_PRODUCT_FILE, PROJECT_SCOPE_INVALID]
constraints: U3 owns Offer acceptance/publication state and ProductFileVersion metadata/approval per approved Units Generation and updated Domain Design ownership resolution (components.md/ADR-002/ADR-003); U6 owns checkout/payment/delivery/evidence and consumes this contract; checkout/payment activation requires state=Published via individually approved Publish Offer & Activate Checkout + approved ProductFileVersion; buyer page shows single coming soon with no pay CTA otherwise
```

### C09 — U4 ReferralCode → U6 Commerce

```yaml
kind: shared-schema
contract: C09-referral-code-contract
provider: U4 u4-content-referral-approval
consumer: U6 u6-commerce-referral-delivery-evidence
version: v1
operation: resolveReferralCode
request: { projectId: string, code: string }
response: { valid: boolean, code: string, proposalId: string|null, expired: boolean }
failures: [REFERRAL_CODE_INVALID, REFERRAL_CODE_EXPIRED]
notes: valid code maps code->proposalId and U6 carries attribution token into Razorpay order/payment record; invalid/expired code errors and attributed checkout is prevented; only explicitly missing code or the continue-without-code path proceeds unattributed (not counted toward any post); untraceable attribution is marked unattributed and never counted toward first-rupee milestone
```

### C10 — U5 Publication → U6 Commerce

```yaml
kind: shared-schema
contract: C10-publication-reference
provider: U5 u5-instagram-publish-insights
consumer: U6 u6-commerce-referral-delivery-evidence
version: v1
operations:
  readPublication:
    request: { projectId: string, 'publicationId?': string, 'referralCode?': string }
    response: { publicationId: string, proposalId: string, referralCode: string, platformPostId: string|null, publishStatus: "Publishing|Published|Publish failed", publishedAt: string|null }
  listRecentPublications:
    request: { projectId: string, 'limit?': integer }
    response: { publications: [ { publicationId: string, proposalId: string, referralCode: string, platformPostId: string|null, publishStatus: "Publishing|Published|Publish failed", publishedAt: string|null, 'captionExcerpt?': string } ] }
failures: [PUBLICATION_NOT_FOUND, PROJECT_SCOPE_INVALID]
notes: attribution to originating post requires valid referral code linked to a publication; /go/[token] click-out records click activity only, never money; listRecentPublications feeds U6 Dashboard published-posts/activity DTO
```

### C11 — U7 Learning fact intake/read DTO → U6 Commerce

```yaml
kind: shared-schema
contract: C11-commerce-learning-fact-intake
provider: U7 u7-learning-playbook-suggestion-verdict
consumer: U6 u6-commerce-referral-delivery-evidence
version: v1
operations:
  submitMetricFact:
    request: { projectId: string, factKind: "payment_verified|delivery_confirmed|evidence_updated|refund_invalidated|click_out_recorded|sale_verified", dedupeKey: string, occurredAt: string, publicationId: string|null, payload: object }
    response: { accepted: boolean, factId: string }
  readLearningSummary: { request: { projectId: string }, response: { suggestionState: string, latestDecision: string|null, measured: boolean } }
  read30DayWindow: { request: { projectId: string }, response: { firstPublishedAt: string|null, dayOf30: integer|null, windowEndsAt: string|null } }
failures: [INVALID_FACT_PAYLOAD, DUPLICATE_FACT, PROJECT_SCOPE_INVALID]
direction: Commerce -> Learning (ADR-005/components.md); U6 Commerce calls U7-owned submitMetricFact to enqueue facts (U6 depends on U7); U7 never calls U6
```

```yaml
asyncapi: 2.6.0
info: { title: Commerce to Learning fact intake, version: "1.0.0" }
contract: C11-commerce-learning-fact-event
specOwner: U7 u7-learning-playbook-suggestion-verdict
publisher: U6 u6-commerce-referral-delivery-evidence
subscriber: U7 u7-learning-playbook-suggestion-verdict
channels:
  commerce.fact.recorded:
    publish:
      summary: "Published by U6 Commerce into U7-owned fact intake; U7 subscribes/projects and never calls U6"
      message:
        name: CommerceFactRecorded
        payload:
          projectId: string
          factKind: "payment_verified|delivery_confirmed|evidence_updated|refund_invalidated|click_out_recorded|sale_verified"
          dedupeKey: string
          occurredAt: string
          publicationId: string|null
          payload: object
          detail: object|null
delivery: transactional outbox from U6 to U7 intake; retry with backoff; dedupe on dedupeKey; click_out_recorded is click activity only and never money; sale_verified carries verified sale fact linked to publication when attributed; detail is optional and kind-specific (click_out_recorded -> { clickOutId, target }; sale_verified -> { offerId }); non-click facts omit detail
```

### C12 — U2 Foundation → U7 Learning

```yaml
kind: shared-schema
contract: C12-foundation-learning-boundary
provider: U2 u2-foundation-security-console
consumer: U7 u7-learning-playbook-suggestion-verdict
version: v1
operations:
  checkPermission: { request: { projectId: string, action: "analyze|update_playbook|accept_suggestion|skip_suggestion" }, response: { allowed: boolean, mode: "none|ask|once|auto", 'requestId?': string, 'grantId?': string, 'expiresAt?': string } }
  appendAudit: { request: { projectId: string, actor: string, action: string, resource: string, timestamp: string, outcome: string }, response: { auditEntryId: string } }
failures: [PERMISSION_BLOCKED, PERMISSION_REQUEST_REQUIRED, PERMISSION_EXPIRED, UNAUTHENTICATED, PROJECT_SCOPE_INVALID]
```

### C13 — U3 Brain decision records → U7 Learning

```yaml
kind: shared-schema
contract: C13-decision-records-read
provider: U3 u3-research-offer-studio
consumer: U7 u7-learning-playbook-suggestion-verdict
version: v1
operation: readDecisionRecords
request: { projectId: string, 'since?': string, 'limit?': integer }
response: { records: [ { decisionId: string, source: string, evidence: string, proposedChange: string|null, createdAt: string } ] }
failures: [PROJECT_SCOPE_INVALID]
notes: read-only immutable records; used by weekly analysis and plan-change proposals
```

### C14 — U4 Content ReviewDesk ∩ accepted change → U7 Learning

```yaml
kind: shared-schema
contract: C14-reviewdesk-plan-change-and-accepted-change
provider: U4 u4-content-referral-approval
consumer: U7 u7-learning-playbook-suggestion-verdict
version: v1
operations:
  submitPlanChangeProposal: { request: { projectId: string, proposal: { decisionId: string, change: string, evidence: string } }, response: { reviewItemId: string, status: "Pending" } }
  applyAcceptedSuggestionChange: { request: { projectId: string, accepted: { changeId: string, suggestion: string, evidence: string, sourceMetrics: array, reasoning: string, expectedOutcome: string, acceptedAt: string } }, response: { applied: boolean, nextDraftContextRef: string } }
  getReviewDeskStatus: { request: { projectId: string, reviewItemId: string }, response: { status: "Pending|Approved|Rejected" } }
failures: [REVIEW_ITEM_NOT_FOUND, PLAN_CHANGE_NOT_ALLOWED, PROJECT_SCOPE_INVALID]
notes: U7 records Accept/Skip and hands AcceptedSuggestionChange to U4; U4 applies it to subsequent draft proposals; owner approval remains required in Queue
```

### C15 — U5 Instagram insights → U7 Learning

```yaml
asyncapi: 2.6.0
info: { title: Instagram insight facts, version: "1.0.0" }
contract: C15-insight-facts
provider: U5 u5-instagram-publish-insights
consumer: U7 u7-learning-playbook-suggestion-verdict
channels:
  insight.snapshot.recorded:
    publish:
      message:
        name: InsightSnapshotRecorded
        payload:
          projectId: string
          publicationId: string
          metric: "reach|saves"
          value: number|null
          availability: "measured|not_yet_measured"
          measuredAt: string
          dedupeKey: string
delivery: idempotent projection; missing metric stored measured=false ("not yet measured", never 0); own clicks and sales are NOT emitted here — U6 Commerce emits click_out_recorded and sale_verified via C11 (correct direction U6 to U7)
```

### C16 — U2 Runtime caps/pause + permission → U8 DailyCycleOrchestrator

```yaml
kind: shared-schema
contract: C16-cap-pause-permission-read
provider: U2 u2-foundation-security-console
consumer: U8 u8-daily-cycle-orchestrator
version: v1
operations:
  listProjects:
    request: {}
    response: { projects: [ { projectId: string, name: string, lifecycleState: string } ] }
  readCapPauseState:
    request: { projectId: string }
    response: { readable: boolean, paused: boolean, capState: "none|daily_reached|lifetime_reached|unreadable", dailyRemainingPaise: integer|null, lifetimeRemainingPaise: integer|null, resetsAtIst: string }
  readSetupReadiness:
    request: { projectId: string }
    response: { setupComplete: boolean, permissionsCapsSaved: boolean, missingPrerequisite: string|null, instagramConnected: boolean, modelProviderConnected: boolean, razorpayConnected: boolean, insightsPermissionGranted: boolean, setupSteps: [ { order: integer, label: string, status: "done|pending", where: string } ] }
  checkPermission: { request: { projectId: string, action: "daily_run" }, response: { allowed: boolean, mode: "none|ask|once|auto", 'requestId?': string, 'grantId?': string, 'expiresAt?': string } }
  appendAudit: { request: { projectId: string, actor: string, action: string, resource: string, timestamp: string, outcome: string }, response: { auditEntryId: string } }
failures: [CAP_STATE_UNREADABLE, PERMISSION_BLOCKED, PERMISSION_REQUEST_REQUIRED, PERMISSION_EXPIRED, PROJECT_SCOPE_INVALID, SETUP_INCOMPLETE]
constraints: "CAP_STATE_UNREADABLE is a closed error code; caller treats unreadable/unavailable cap or pause state as paused (fail closed: no model spend or external action); caps Rs 10/day IST and Rs 500 lifetime, integer paise; approved one-owner one-Instagram-business scope: listProjects returns the single owner project bound to the one Instagram business account for daily runs (no multi-project fan-out); readSetupReadiness gives U8 preflight integration/permission readiness and missingPrerequisite"
```

### C17 — U4 Content drafting allowance → U8 DailyCycleOrchestrator

```yaml
kind: shared-schema
contract: C17-drafting-allowance
provider: U4 u4-content-referral-approval
consumer: U8 u8-daily-cycle-orchestrator
version: v1
operations:
  checkDraftingAllowance:
    request: { projectId: string, nowIst: string }
    response: { allowed: boolean, remaining: integer, limit: 3, windowStartsAt: string, windowEndsAt: string }
  requestDailyDrafts:
    request: { projectId: string, dailyRunId: string, scheduledForIst: string, 'maxNewProposals?': integer }
    response: { created: integer, proposalIds: [string], allowanceUsed: integer, 'skippedReason?': string }
failures: [PROJECT_SCOPE_INVALID, DRAFT_LIMIT_REACHED, OFFER_NOT_ACCEPTED]
notes: rolling seven-day limit max 3 new post proposals incl owner-requested drafting; requestDailyDrafts is the U4-provided daily drafting operation used by U8 daily run, bounded by allowance + permission + accepted-offer prerequisite; it creates proposals that still pass normal self-evaluation/owner approval (never auto-publishes) and returns skippedReason when blocked
```

### C18 — U5 Instagram insights collection → U8 DailyCycleOrchestrator

```yaml
kind: shared-schema
contract: C18-insights-collection-request
provider: U5 u5-instagram-publish-insights
consumer: U8 u8-daily-cycle-orchestrator
version: v1
operation: collectInsightsForDailyRun
request: { projectId: string, dailyRunId: string, scheduledForIst: string }
response: { collected: boolean, insightsPermissionGranted: boolean, missingPermissionRecorded: boolean, updatedPublications: integer, 'skippedReason?': string }
failures: [INSIGHTS_PERMISSION_MISSING, PROJECT_SCOPE_INVALID]
constraints: loop-published posts only; missing permission recorded; no metrics fabricated; idempotent by dailyRunId/publication
```

### C19 — U7 Learning suggestion/verdict → U8 DailyCycleOrchestrator

```yaml
kind: shared-schema
contract: C19-suggestion-verdict-check
provider: U7 u7-learning-playbook-suggestion-verdict
consumer: U8 u8-daily-cycle-orchestrator
version: v1
operations:
  evaluateSuggestionForDailyRun: { request: { projectId: string, dailyRunId: string, scheduledForIst: string }, response: { suggestionRaised: boolean, slotState: "Open|Accepted|Skipped|Verdict|Closed", 'suggestionId?': string } }
  check30DayVerdict: { request: { projectId: string, dailyRunId: string }, response: { verdictDue: boolean, verdictGenerated: boolean, 'outcome?': "verified|no_sale|evidence_incomplete" } }
failures: [PROJECT_SCOPE_INVALID, NOT_ENOUGH_DATA]
constraints: single suggestion slot only; 30-day verdict reuses same slot; never second suggestion
```

### C20 — U2 Foundation scheduler credential/PUBLIC_API → U9 Scheduler Operations

```yaml
kind: shared-schema
contract: C20-scheduler-credential-and-exemption
provider: U2 u2-foundation-security-console
consumer: U9 u9-scheduler-operations
version: v1
operations:
  validateSchedulerCredential: { request: { headers: { "x-scheduler-credential": string } }, response: { ok: boolean, 'schedulerId?': string } }
  resolveOwnerProject: { request: {}, response: { projectId: string, name: string, lifecycleState: string } }
routeExemption:
  route: "/api/daily-cycle/tick"
  originHeaderRequired: false
  ownerSessionRequired: false
  auth: dedicated scheduler credential
  rejected: 401 on missing/invalid credential
failures: [SCHEDULER_CREDENTIAL_MISSING, SCHEDULER_CREDENTIAL_INVALID]
constraints: middleware PUBLIC_API exemption covers `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick`, `/api/daily-cycle/tick`; owner console writes remain owner-session+same-origin
```

### C21 — U8 DailyCycleOrchestrator → U9 Scheduler Operations

```yaml
kind: shared-schema
contract: C21-daily-cycle-invocation
provider: U8 u8-daily-cycle-orchestrator
consumer: U9 u9-scheduler-operations
version: v1
operation: runDailyCycle
request: { projectId: string, scheduledForIst: string, trigger: "scheduler" }
response: { runId: string, projectId: string, outcome: "completed|skipped_paused|blocked_missing_prerequisite|already_ran", checksSummary: object, startedAt: string, completedAt: string }
failures: [INVALID_SCHEDULE_WINDOW, PROJECT_SCOPE_INVALID]
constraints: exactly once daily at 09:00 IST Asia/Kolkata; projectId is required and is the single owner account's one Instagram business project (approved one-owner, one-Instagram-business scope); U9 resolves projectId via C20 resolveOwnerProject (the single owner project bound to the one Instagram professional account); no multi-project fan-out in version one; duplicate invocation on same IST date returns the existing run idempotently with outcome already_ran (200, never 409); idempotent by projectId+scheduledForIst; never publishes content or activates offer; credential validated before call by U2 contract
```

## Public/external contract specs

### X01 — Public buyer web (U6)

```yaml
openapi: 3.0.3
info: { title: Public buyer referral/checkout/delivery API, version: "1.0" }
paths:
  /go:
    get: { summary: "Buyer referral-code entry page (new page, not a redirect); shows code form or single coming soon when offer Unpublished", responses: { "200": { description: "Entry form or coming soon" } } }
    post:
      summary: "Submit referral code or continue without a code; validates code before checkout and issues attribution token"
      requestBody: { required: true, content: { application/json: { schema: { type: object, properties: { code: { type: string, nullable: true }, continueWithoutCode: { type: boolean, default: false } } } } } }
      responses:
        "200": { description: "Valid: { valid: true, attributionToken: string, proposalId: string, offerId: string }; or continueWithoutCode: { attributed: false, attributionToken: null, message: 'Purchase will not be counted toward any post' }" }
        "400": { description: "REFERRAL_CODE_INVALID | REFERRAL_CODE_EXPIRED | REFERRAL_CODE_REQUIRED: { code, message, canCorrect: true }" }
        "409": { description: "OFFER_NOT_PUBLISHED -> coming soon" }
  /go/{token}:
    get: { summary: "Existing click-out redirect (separate responsibility from /go); records ClickOut activity only; never creates sale/payment/revenue", responses: { "302": { description: "Redirect to destination" }, "404": { description: "CLICK_TARGET_NOT_FOUND" } } }
  /buy/{token}:
    get: { summary: "Product page: Published+approved file shows offer/price/pay CTA; otherwise single coming soon page", responses: { "200": { description: "Product or coming soon" } } }
  /api/buy/{token}/checkout:
    post:
      summary: "Create checkout only when offer Published + individually approved publish action + approved ProductFileVersion + setup/permissions complete; carries validated attribution token into Razorpay order"
      requestBody: { required: false, content: { application/json: { schema: { type: object, properties: { attributionToken: { type: string, nullable: true } } } } } }
      responses:
        "200": { description: "{ checkoutUrl: string, attribution: 'attributed'|'unattributed' }" }
        "400": { description: "REFERRAL_CODE_INVALID | REFERRAL_CODE_EXPIRED | ATTRIBUTION_TOKEN_INVALID" }
        "409": { description: "CHECKOUT_NOT_ACTIVE | OFFER_NOT_PUBLISHED | NO_APPROVED_PRODUCT_FILE | SETUP_INCOMPLETE" }
        "429": { description: "RATE_LIMITED" }
  /api/commerce/delivery/{deliveryId}:
    get: { summary: "Stream approved product file with token, expiry and download-limit validation; records delivery confirmation", responses: { "200": { description: "File stream" }, "404": { description: "DELIVERY_NOT_FOUND" }, "410": { description: "DELIVERY_EXPIRED_OR_LIMIT" } } }
security: public; checkout/referral same-origin rate-limited; /go remains separate from /go/{token} click-out redirect
```

### X02 — Razorpay (U6 outbound OpenAPI + inbound AsyncAPI webhook)

```yaml
openapi: 3.0.3
info: { title: Razorpay outbound integration contract, version: "1.0" }
paths:
  /payment_links:
    post: { summary: "Create Razorpay payment link (only Pending checkout written)", security: [{ razorpayKey: [] }], responses: { "200": { description: "checkoutUrl + providerRef" }, "4xx/5xx": { description: "CLOSED_ERROR; no paid record written" } } }
components:
  securitySchemes:
    razorpayKey: { type: apiKey, in: header, name: Authorization }
responseTimeoutMs: 10000
retry: idempotent create only with stable reference; ambiguous outcome recorded as exception; no blind retry
```

```yaml
asyncapi: 2.6.0
info: { title: Razorpay payment/refund webhook contract, version: "1.0.0" }
contract: X02-razorpay-webhook
provider: U6 u6-commerce-referral-delivery-evidence
consumer: "External: Razorpay"
channels:
  /api/webhooks/payment:
    subscribe:
      message:
        name: RazorpayWebhookEvent
        headers: { X-Razorpay-Signature: string }
        rawBodyRequired: true
        payload:
          eventId: string
          event: "payment.captured|payment.failed|refund.created|chargeback"
          payload: object
dedupeKey: "pay:<event.id>"
failures: [INVALID_SIGNATURE, BAD_BODY, DUPLICATE_EVENT, UNSUPPORTED_EVENT]
behavior: verify HMAC on raw body before parse; 200 for accepted/duplicate; 400 for invalid signature/bad body; record verified paid transaction only (not sale until delivery+attribution+owner confirmation); pending/failed/refunded/chargeback never success; provider retries on 5xx; handler idempotent
```

### X03 — Instagram / Meta Graph API (U5 outbound OpenAPI + inbound AsyncAPI webhook)

```yaml
openapi: 3.0.3
info: { title: Instagram/Meta Graph outbound integration contract, version: "1.0" }
paths:
  /oauth/authorize: { get: { summary: "Instagram Login requesting instagram_business_basic, instagram_business_content_publish, instagram_business_manage_insights", responses: { "302": { description: "OAuth flow" } } } }
  /{igUserId}/media: { post: { summary: "Create media container from public URL (JPEG image) within 24h publish window", responses: { "200": { description: "containerId" }, "4xx": { description: "PLATFORM_LIMIT_OR_API_ERROR plain owner reason" } } } }
  /{igUserId}/media_publish: { post: { summary: "Publish approved exact version once with stable idempotency key; reconcile uncertain outcomes before retry", responses: { "200": { description: "platformPostId" } } } }
  /{igUserId}/content_publishing_limit: { get: { summary: "Read live daily publishing limit", responses: { "200": { description: "quota usage" } } } }
  /{igUserId}/insights: { get: { summary: "Read reach/saves native insights for loop-published posts only; clicks and sales come from U6 via C11; missing permission fails clearly, no fabricated metrics", responses: { "200": { description: "metrics" }, "403": { description: "INSIGHTS_PERMISSION_MISSING" } } } }
runtime: live calls refused unless INSTAGRAM_LIVE=1 + keys; tests use stub client
```

```yaml
asyncapi: 2.6.0
info: { title: Instagram webhook contract, version: "1.0.0" }
contract: X03-instagram-webhook
provider: U5 u5-instagram-publish-insights
consumer: "External: Instagram/Meta"
channels:
  /api/webhooks/instagram:
    subscribe:
      message:
        name: InstagramWebhookEvent
        headers: { X-Hub-Signature-256: string }
        rawBodyRequired: true
        payload: object
failures: [INVALID_SIGNATURE, DUPLICATE_EVENT, UNSUPPORTED_EVENT]
behavior: raw-body HMAC verified before parse; deterministic dedupe; 200 accepted/duplicate; 400 invalid signature; no DM automation/replies; no historical content reading
```

### X00 — Console BFF shared guard contract (U2)

```yaml
openapi: 3.0.3
info: { title: Console BFF shared guard contract, version: "1.0" }
contract: X00-console-guard
provider: U2 u2-foundation-security-console
consumers: [U3 u3-research-offer-studio, U4 u4-content-referral-approval, U5 u5-instagram-publish-insights, U6 u6-commerce-referral-delivery-evidence, U7 u7-learning-playbook-suggestion-verdict, "External: owner browser"]
security:
  ownerSession: { type: apiKey, in: cookie, name: "ai_founder_session" }
  sameOrigin: { type: apiKey, in: header, name: "Origin" }
components:
  schemas:
    Error: { type: object, required: [code, message, retryable], properties: { code: { type: string }, message: { type: string }, retryable: { type: boolean } } }
responses:
  "400": { description: "VALIDATION" }
  "401": { description: "UNAUTHENTICATED" }
  "403": { description: "FORBIDDEN_ORIGIN" }
constraints: owner session + same-origin required for every owner-originated console write; strict body validation; auth failures 401/403; no secrets/tokens/PII in views; each X04a–X04f group's payload spec is owned by the single provider unit named in its row and references this U2-owned guard contract
```

### X04a — Owner console BFF settings routes (U2)

```yaml
openapi: 3.0.3
info: { title: Console BFF settings routes, version: "1.0" }
security:
  ownerSession: { type: apiKey, in: cookie, name: "ai_founder_session" }
  sameOrigin: { type: apiKey, in: header, name: "Origin" }
paths:
  /api/console/settings/*:
    post: { summary: "Permission mode/connections/caps save (U2 payloads)", responses: { "200": { description: "ok" }, "400": { description: "VALIDATION" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" } } }
  /api/console/settings/permission-requests/{requestId}/decision:
    post: { summary: "PermissionRequestCard approve/deny action on Queue (U2 payload: decision approve_once|deny; records decision/timestamp/outcome; pauses until decided)", requestBody: { required: true, content: { application/json: { schema: { type: object, properties: { decision: { type: string, enum: [approve_once, deny] } } } } } }, responses: { "200": { description: "PermissionRequest updated" }, "400": { description: "VALIDATION" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" }, "409": { description: "PERMISSION_REQUEST_EXPIRED" } } }
constraints: provider U2 owns payload spec; shared guard contract (owner session + same-origin + error envelope) owned by U2 (X00); strict body validation; no secrets/tokens/PII in views
```

### X04b — Owner console BFF approvals routes (U4)

```yaml
openapi: 3.0.3
info: { title: Console BFF approvals routes, version: "1.0" }
security: { ownerSession: { type: apiKey, in: cookie, name: "ai_founder_session" }, sameOrigin: { type: apiKey, in: header, name: "Origin" } }
paths:
  /api/console/approvals/*:
    post: { summary: "Queue approve/edit/reject/Request Draft and retry-publish (U4 payloads)", responses: { "200": { description: "ok" }, "400": { description: "VALIDATION" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" } } }
  /api/console/approvals/{proposalId}/retry-publish:
    post: { summary: "Owner retry for Publish failed item (U4 payload; calls C06 createPublishRetryRequest only; U4 never calls U5; U5 later reads pending request via getPendingPublishRetryRequest and reports reconciliation via recordPublishReconciliation)", responses: { "200": { description: "Publish retry requested or Reconciliation pending" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" }, "409": { description: "RETRY_BLOCKED_RECONCILIATION_REQUIRED|NOT_PUBLISHABLE" } } }
constraints: provider U4 owns payload spec; shared guard (owner session + same-origin + error envelope) owned by U2 (X00)
```

### X04c — Owner console BFF brain/offer/product-file routes (U3)

```yaml
openapi: 3.0.3
info: { title: Console BFF research/offer/product-file routes, version: "1.0" }
security: { ownerSession: { type: apiKey, in: cookie, name: "ai_founder_session" }, sameOrigin: { type: apiKey, in: header, name: "Origin" } }
paths:
  /api/console/brain/*: { post: { summary: "Research/offer accept/propose another and Publish/Unpublish Offer & Checkout actions (U3 payloads)", responses: { "200": { description: "ok" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" }, "409": { description: "OFFER_NOT_PUBLISHABLE|NO_APPROVED_PRODUCT_FILE" } } } }
  /api/console/projects/{projectId}/studio/product-file/*: { post: { summary: "Product-file upload/approve version (U3 payloads)", responses: { "200": { description: "ok" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" } } } }
constraints: provider U3 owns payload spec; shared guard (owner session + same-origin + error envelope) owned by U2 (X00)
```

### X04d — Owner console BFF evidence/delivery routes (U6)

```yaml
openapi: 3.0.3
info: { title: Console BFF evidence/delivery routes, version: "1.0" }
security: { ownerSession: { type: apiKey, in: cookie, name: "ai_founder_session" }, sameOrigin: { type: apiKey, in: header, name: "Origin" } }
paths:
  /api/console/projects/{projectId}/studio/evidence/*: { post: { summary: "Owner stranger/loop confirmation and delivery retry (U6 payloads)", responses: { "200": { description: "ok" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" } } } }
constraints: provider U6 owns payload spec; shared guard (owner session + same-origin + error envelope) owned by U2 (X00)
```

### X04e — Owner console BFF learning/playbook/suggestion routes (U7)

```yaml
openapi: 3.0.3
info: { title: Console BFF learning/playbook/suggestion routes, version: "1.0" }
security: { ownerSession: { type: apiKey, in: cookie, name: "ai_founder_session" }, sameOrigin: { type: apiKey, in: header, name: "Origin" } }
paths:
  /api/console/learning/*: { post: { summary: "Suggestion Accept/Skip, verdict decisions, analysis/playbook reads (U7 payloads)", responses: { "200": { description: "ok" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" } } } }
constraints: provider U7 owns payload spec; shared guard (owner session + same-origin + error envelope) owned by U2 (X00)
```

### X04f — Owner console BFF Instagram routes (U5)

```yaml
openapi: 3.0.3
info: { title: Console BFF Instagram routes, version: "1.0" }
security: { ownerSession: { type: apiKey, in: cookie, name: "ai_founder_session" }, sameOrigin: { type: apiKey, in: header, name: "Origin" } }
paths:
  /api/console/instagram/*: { post: { summary: "Connect/reconnect/disconnect Instagram, connection status (U5 payloads; token deletion delegated to U2 C04)", responses: { "200": { description: "ok" }, "401": { description: "UNAUTHENTICATED" }, "403": { description: "FORBIDDEN_ORIGIN" } } } }
constraints: provider U5 owns payload spec; shared guard (owner session + same-origin + error envelope) owned by U2 (X00)
```

### X05 — Scheduler ingress (`/api/daily-cycle/tick`, U9)

```yaml
openapi: 3.0.3
info: { title: Daily cycle scheduler ingress, version: "1.0" }
paths:
  /api/daily-cycle/tick:
    post:
      summary: "Dedicated scheduler ingress for exactly one daily 09:00 IST run for the single owner project; delegates credential validation to Foundation, resolves projectId via C20 resolveOwnerProject, and invokes U8 DailyCycleOrchestrator runDailyCycle"
      requestBody: { required: false, content: { application/json: { schema: { type: object, properties: { projectId: { type: string } } } } } }
      security: [{ schedulerCredential: [] }]
      responses:
        "200": { description: "DailyRunRecord outcome; duplicate invocation on same IST date returns existing run idempotently with outcome already_ran (never 409)" }
        "401": { description: "SCHEDULER_CREDENTIAL_MISSING/SCHEDULER_CREDENTIAL_INVALID" }
components:
  securitySchemes:
    schedulerCredential: { type: apiKey, in: header, name: "x-scheduler-credential" }
middleware:
  publicApiExemption: "/api/daily-cycle/tick"
  ownerSessionRequired: false
  originHeaderRequired: false
timezone: "Asia/Kolkata"
schedule: "0 9 * * * (09:00 IST once daily)"
constraints: "never publishes content or activates offer; fail closed when cap/pause state unreadable; duplicate tick same IST date returns 200 already_ran idempotently; projectId from optional body or C20 resolveOwnerProject (single owner project only)"
```

### X06 — Model provider APIs via Runtime ProviderHub (U2)

```yaml
openapi: 3.0.3
info: { title: ProviderHub outbound model provider contract, version: "1.0" }
paths:
  /complete:
    post:
      summary: "Only path to model providers; reserve against ₹10/day IST and ₹500 lifetime caps before dispatch; key only in Authorization header; no silent fallback"
      security: [{ providerKey: [] }]
      responses:
        "200": { description: "completion + usage; settle reservation with proof" }
        "402/429": { description: "CAP_EXCEEDED or provider rate limit; release reservation; fail closed on ambiguity" }
        "4xx/5xx": { description: "closed provider error; release/fail without blind retry" }
timeoutSeconds: 45
retry: no silent provider fallback; ambiguous outcome recorded as exception/caps hold
liveCallsRefusedInTests: true
```

## Contract ownership rules

- **Owner = provider unit** (Q3 A). The contracts table records the Owner for every boundary; internal shared schemas and external specs live with that provider unit and are versioned with its code.
- **Consumer read-only:** consumer units (and external consumers) treat specs as read-only; any change request goes through the provider unit. Provider updates its spec, tests and contract fixtures before consumers rely on them.
- **Breaking changes:** removing/renaming/retyping a field or changing semantics is breaking; requires coordinated provider+consumer update, updated tests, and a recorded decision; no breaking change without owner approval. Additive optional fields are allowed and consumers ignore unknown fields (Q4 A).
- **External stability:** webhook paths (`/api/webhooks/*`) and scheduler route (`/api/daily-cycle/tick`) keep stable paths; webhook signature verification and dedicated scheduler credential validation are mandatory contract terms.
- **Security:** owner-originated console writes require valid owner session + same-origin; provider webhooks verify provider signatures; scheduler routes require dedicated scheduler credential; unauthenticated/invalid requests rejected; secrets/tokens never logged or returned in views.

## Error, timeout and retry conventions

- Sync calls return the existing `Result<T, Failure>` shape: closed `code`, plain-language owner `message`, `retryable` boolean.
- Bounded timeouts: internal reads 2s; model provider calls 45s; external API calls use existing runtime timeouts; delivery stream 60s where existing; scheduler run bounded per existing job budgets.
- Idempotent retries only where safe: publish operation/idempotency key + reconcile uncertain outcomes before retry (never blind republish); payment webhook dedupe `pay:<event.id>`; webhook deterministic dedupe; daily run idempotent by project+IST date; metrics/outbox dedupe keys.
- Fail closed: ambiguous cap check, rule-engine error, or unreadable/unavailable cap/pause state is treated as paused (no model spend/external action); errors surfaced/logged, never silent.
- No silent provider fallbacks; live external calls refused in tests (`*_LIVE=1` + keys required, stubs at existing runtime seams).

## Open questions

| Contract | Question | Blocks |
|---|---|---|
| None | No unresolved contract points; all boundaries are resolved by this summary and owner answers Q1–Q5. | — |
