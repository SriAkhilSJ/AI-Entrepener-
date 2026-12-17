# Observability Design — U5 Instagram

Derived from `nfr-requirements/observability-requirements.md`.

## Structured events (safe metadata only)

| Event | Fields (ids/codes/counts only) | Never includes |
|---|---|---|
| `instagram.publish` (NFR27.1) | projectId, publicationId, operationRef, reviewItemId, kind, state, attempt, durationMs, failureCode, retryAfterSeconds | caption text, media bytes, token, app secret |
| `instagram.webhook` (NFR27.2) | projectId (when resolved), field, providerEventId deterministic event key (when available; not a bare object id), outcome (`accepted|duplicate|bad_signature|unknown_account|unpermitted`), status | raw body, comment text, DM text, authorRef, participantRef |
| `instagram.insights` (NFR27.3) | projectId, source, level, snapshotsRecorded, duplicatesSkipped, windowStart, windowEnd, durationMs | raw provider response, PII |
| `instagram.dm` (NFR27.4) | projectId, conversationId, messageId, direction, state, attempt, windowState, failureCode, retryAfterSeconds | message text, participantRef, authorRef |

## MetricsPort facts (C7)

Each newly recorded InsightSnapshot emits C7 facts `{ factId, projectId, kind, occurredAt, payload }`: `factId = sha256("fact:ig-insight:v1:" + dedupeKey + ":" + metricKey)` for idempotency; `kind` mapped (`reach -> reach`, `impressions -> impression`, `comments -> comment`, other native metrics -> `impression`); `occurredAt = windowEnd`; payload carries snapshotId, level, source, metricKey, value, windowStart, windowEnd, publicationId/providerObjectId when present.

DM facts also use C7 `MetricsPort.recordFact` with kind `dm`:
- **Message fact:** `factId = sha256("fact:ig-dm-msg:v1:" + messageId)`, `occurredAt = sentAt` (outbound sent) or `createdAt` (inbound received), payload exactly `{ messageId, conversationId, direction, state }`.
- **Conversation outcome fact:** `factId = sha256("fact:ig-dm-outcome:v1:" + conversationId + ":" + outcome)`, `occurredAt = updatedAt`, payload exactly `{ conversationId, qualified, outcome }`; `outcomeNote` is included only when present and already a redacted owner-entered note (max 200 chars, never copied from DM text or customer data); otherwise omitted.
- **Excluded data:** raw message text, participantRef, authorRef, unredacted outcomeNote and any customer data are never included in a C7 fact payload. A contract-shape test pins the C7 fields and replay idempotency for both insight and DM facts.

## Audit and refusal visibility (NFR27.5)

Every refusal/failure code U5 can raise is logged with its code and appended to U1 audit: `APPROVAL_STALE`, `APPROVAL_NOT_ACTIVE`, `APPROVAL_SCOPE_MISMATCH`, `PROJECT_PAUSED`, `TOKEN_REVOKED`, `WINDOW_EXPIRED`, `RATE_LIMITED`, `ACCOUNT_ALREADY_BOUND`, `RECONCILIATION_UNAVAILABLE`, `RECONCILIATION_AMBIGUOUS`, `OUTCOME_UNKNOWN`, publish/DM failure codes, webhook signature failure (401) and unknown account (404). ManualReview states are owner-visible with recovery instructions and are never cleared without owner confirmation or an explicit new attempt. Audit `details` and error envelopes carry ids, codes, counts and hashes only — never comment text, DM text, raw webhook body or PII; `failureReason` is a safe code/description, never raw message/comment text. Unresolved-project webhook refusals are portfolio-level audit entries (`projectId = null`, actor `system`, action `instagram.webhook_refused`, subjectKind `webhook_security`, subjectId `signature_failure` or `unknown_account:<hash prefix>`, details `{ outcome, status }`). Failed Publication/DmMessage rows stay visible to the owner with failureCode/failureReason. Render failures belong to U4 and are not emitted by U5.

## Connection health (NFR27.6)

- Internal health snapshot per project: connection state (`Disconnected|Connected|Revoked|Error`), banner shown (state != Connected), last successful verification/call time, consecutive failures, last failure code. Exposed only on authenticated owner/U8 surfaces.
- C16 `/api/health` returns only `{status, version}`; `/api/ready` returns generic readiness checks; neither includes project ids, counts, connection state or error detail.

## SLI / alert posture

- SLI: publish success rate per project, webhook ack latency p95 (<= 500 ms), webhook rejection rate, rate-limited count, reconnect/banner age, failed publication/DM count.
- Alerts (free-host compatible, log/health based): project connection not Connected for > 15 minutes while items are pending; repeated `TOKEN_REVOKED`; webhook 401/404 burst; failed publication/DM at attempt 3; tick drain unable to clear queue.
- Correlation: `projectId`, `operationRef`/`operationMarker` and `publicationId`/`messageId` accompany every log line so one operation can be traced from webhook through publication/DM and MetricsPort fact.
