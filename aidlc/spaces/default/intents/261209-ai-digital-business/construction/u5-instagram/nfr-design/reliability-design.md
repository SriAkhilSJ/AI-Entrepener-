# Reliability Design — U5 Instagram

Derived from `nfr-requirements/reliability-requirements.md`, functional design states and contracts C10/C12.

## Publication lifecycle (NFR26.1, NFR26.2)

1. **Intent before call:** resolve/request publish Authorization, verify ContentItem current version/hash, recompute C10 canonical hash (`APPROVAL_STALE` on mismatch), then insert `Publication` Pending with project-unique `operationRef` (or reuse existing row for same reviewItem/version/hash), `attempt = 1`, `operationMarker = sha256("ig-publish-op:v1:" + projectId + ":" + operationRef)` truncated to 24 hex chars, passed with `operationRef` as provider media metadata (never alters approved caption/firstComment/media).
2. **Call edge:** consume exactly one fresh single-use Authorization through U4 `consumeAuthorization` on `Pending -> Publishing` (or retry edges) and call `InstagramClient.publish` with 30 s timeout.
3. **Success/reconcile:** success records Published with platformPostId/permalink/publishedAt (terminal). Timeout/unknown enters `Reconciling`; reconcile recent media within 10 minutes by matching operationMarker; a match records Published with existing ids without reposting; no match after window and `attempt < 3` allows one controlled retry via `Reconciling -> Publishing` (fresh authorization consumed and `attempt` incremented once there; `Failed -> Reconciling`/`BlockedReconnect -> Reconciling` carry only retryable/attempt<3 guard and do not increment or consume).
4. **Rate limit:** state `RateLimited`, failureCode `RATE_LIMITED`, `nextAttemptAt = now + retryAfterSeconds`; re-enters `Publishing` only when `now >= nextAttemptAt`, `attempt < 3`, with one fresh consumed authorization and `attempt + 1`; `attempt 3` or non-retryable -> Failed.
5. **Failure:** Failed stores non-blank failureCode/failureReason; attempt 3 or non-retryable is terminal; owner retry only for retryable failure while `attempt < 3`, same operationRef, fresh authorization. BlockedReconnect on `TOKEN_REVOKED`; post-reconnect retry allowed only while `attempt < 3` and approval/content still valid, with fresh authorization. U5 never creates a ReviewItem/Approval; if approval invalid, owner must re-approve through U4.

## DM lifecycle (NFR26.5)

- Inbound verified message: record `DmMessage` Received with unique project `providerMessageId`, upsert project-scoped `Conversation`, set `lastInboundAt`, `windowExpiresAt = lastInboundAt + 24h`, state `Open`, reopening WindowExpired/Closed.
- Outbound reply: require approved `dm_reply` ReviewItem, consume action `reply` Authorization (subjectId = conversationId, DM hash recomputed), require conversation Open and owner-approved links/listings; insert Pending with unique `operationRef`, `operationMarker = sha256("ig-dm-op:v1:" + projectId + ":" + operationRef)` truncated to 24 hex chars passed as client message reference metadata, `attempt = 1`; call `sendDm` 30s timeout; success Sent with providerMessageId/sentAt; timeout/unknown reconciles recent messages within 10 minutes by marker before controlled retry; RateLimited/attempt max 3/fresh authorization per call edge mirror Publication; attempt 3 or non-retryable terminal Failed; TOKEN_REVOKED BlockedReconnect.
- Window guard: `now >= windowExpiresAt` -> WindowExpired, refuse outbound `WINDOW_EXPIRED`; owner may close Open/WindowExpired -> Closed, refuses sends, new permitted inbound reopens Open.

## Connection and failure handling (NFR26.3, NFR26.7)

- **Connection guard:** every Instagram call goes through one guard checking U1 connection state = Connected and project scope; Disconnected/Revoked/Error refuse with connection-blocked code and banner; TOKEN_REVOKED moves publication/DM to BlockedReconnect and U1 connection to Revoked; reconnect to Connected clears banner and lets the next authorized operation run.
- **Webhook handling (NFR26.6):** signature verification before parse/write; invalid/missing -> 401 + audit, no domain row; unknown account -> 404 + audit, no domain row; replay `(projectId, providerEventId)` -> 200 no-op; each accepted event processed atomically (WebhookEvent + domain row + audit in one transaction) so partial writes never occur.
- **Fail closed:** missing connection, invalid/stale authorization, paused project, closed/expired window, malformed payload and provider errors surface coded refusals and persisted state; failed publish/DM never silently dropped; no busy loop.
- **Timeouts/retries:** 30 s per Instagram call; retry only 429/5xx transient through reconciliation; jittered backoff via U2 job runner; no retry on 4xx non-retryable.
