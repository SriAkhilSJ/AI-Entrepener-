# Functional Specification — U5 Instagram

Source of truth for workflows and state machines. `entities.md` owns the data shape and `rules.md` the decision logic.

Stories implemented here: **US8.1** (publish and reconnect), **US9.1** (sell through DMs — U5 qualifies and replies with approved links; U6 owns sale/checkout). U5 is the only Instagram caller and owns `InsightSnapshot`; it never approves content, sells, charges or creates a ReviewItem/Approval.

## Workflows

### W1 — Connect and reconnect

1. Each project links at most one professional Instagram account. The owner starts connect or reconnect for a project through U1's `InstagramConnection` repository; U5 reads and updates that connection state only through U1 and stores the encrypted token in U1 Vault as a secret id (BR5.1). `InstagramConnection` is unique on `providerAccountId` (C1), so connecting an account already bound to another project is refused `ACCOUNT_ALREADY_BOUND`.
2. U5 verifies the token against Instagram before treating the connection as `Connected`. A missing, invalid, expired or revoked token sets the connection to `Reconnecting`/`Blocked` and exposes a banner state for the console (BR5.1, BR5.5).
3. While the connection is not connected, every publish, DM send, insight pull and comment read is refused with a connection-blocked error; no Instagram call is made (BR5.5).
4. When the owner reconnects and verification succeeds, the connection returns to `Connected`, the banner clears, and the next authorized operation may run. Failed publications remain visible with their failure state for a controlled retry or owner action (BR5.4, BR5.5).

### W2 — Publish an approved post, carousel or reel

1. A scheduled/approved `ContentItem` enters publish. U5 accepts the exact publish request `(projectId, approvalId, contentHash, subjectId/contentItemId, version)` and requests a U4 `Authorization` with `action: publish` through the C9 `ApprovalGate.authorize(req)` handoff against the still-Active Approval/version/hash. The authorization is consumed only after the C10 hash recompute (step 2) and the `Pending` intent row write (step 3), immediately before the network call (matching `Pending -> Publishing`), through the U4 `approvalGate` module's `consumeAuthorization(db, ownerId, authorizationId, tuple, options)` call (the U4 implementation of C9 single-use consumption; C9's interface lists `request`/`approve`/`authorize` only). Consumption revalidates the exact tuple in the global lock order and sets `consumedAt` once; a paused project, consumed/expired authorization, edited content or tuple mismatch is refused and Instagram is never called (BR5.2).
2. Before the call U5 rebuilds the canonical C10 `PublishInput` from the item's rendered media: `kind` maps `single_image -> image`, `carousel -> carousel`, `reel -> reel`; `caption`; `media` sorted by ascending `order` with `altText` when present; optional `firstComment` and `locationId` included only when present. It recomputes `sha256("publish:v1:" + canonicalStringify(payload))` using the shared `contracts/v1` module and refuses `APPROVAL_STALE` on mismatch (BR5.2). The item's media must already exist in U2 MediaStore as PNG/MP4 rendered output from U4; U5 never re-renders or replaces media.
3. U5 writes the `Publication` intent row in `Pending` with `version` equal to the approved ContentItem/ReviewItem version, `contentHash`, a project-unique `operationRef` (reused only when projectId + reviewItemId + version + contentHash all match the existing row), `attempt = 1`, and a local deterministic `operationMarker = sha256("ig-publish-op:v1:" + projectId + ":" + operationRef)` truncated to 24 hex chars. The marker is a log/audit correlation id only and is never sent in or attached to the approved caption, firstComment or media payload covered by `contentHash`; the network call is made BEFORE any metadata assumption is relied on (BR5.3). A Publication bound to an older version can never be reused or publish a different content version.
4. U5 calls the `InstagramClient.publish` contract C10 with a 30 s timeout. On success it records `Published` with `platformPostId`, `permalink` and `publishedAt`; the publication is terminal and a retry cannot create a second post (BR5.3, BR5.4).
5. On timeout, network failure, 5xx or unknown result, U5 does not post again blindly. It calls the C10 `listRecentMedia(projectId, since, until)` operation, which reads provider-returned recent account media fields (provider media id, caption, media_type, media_product_type, permalink, timestamp) in pages of max 50 within the 10-minute window; Meta does not guarantee a newly accepted post is immediately visible/consistent in that listing, so absence is never proof of non-publication. It matches by exact approved caption, expected generated media type/product type, timestamp window and provider media id not already claimed by any Publication: exactly one unclaimed match marks the attempt complete with that provider id/permalink as `Published` without reposting; a failed or incomplete listing leaves the row `Reconciling` with `failureCode RECONCILIATION_UNAVAILABLE` and never resends (only read-only reconciliation is retried); more than one candidate or an already-claimed match enters `ManualReview` with `failureCode RECONCILIATION_AMBIGUOUS` and never resends; a complete clean listing with no match after the window enters `ManualReview` with `failureCode OUTCOME_UNKNOWN` and never resends. `ManualReview` is owner-visible with recovery instructions: verify the post on Instagram; if it exists, confirm it with its provider id/permalink and record `Published` without any call (a unique partial index on `(project_id, platform_post_id)` prevents assigning one provider post to two Publications and refuses a duplicate claim); if it does not exist, the owner must explicitly request a new attempt under BR5.14 via an atomic state-conditional claim (`WHERE state='ManualReview'`): only one concurrent request transitions the row to `Publishing`, increments `attempt` once and enqueues one job; duplicates are refused with no authorization consumption, no job and no call. The winner's worker consumes a fresh single-use authorization before the publish call; failure after claim sets `Failed` without resending. No unresolved outcome is ever automatically resent (BR5.3).
6. On a rate limit, U5 sets state `RateLimited` with `failureCode = RATE_LIMITED` and `nextAttemptAt = now + retryAfterSeconds`, never busy-looping. Once `nextAttemptAt` has passed, a fresh single-use Authorization is consumed (BR5.14) and the publication re-enters `Publishing` with `attempt` incremented. Only an explicit rate-limit response or an owner-requested retry of a definitive retryable `Failed` outcome (no public post created) or an explicit owner new attempt from `ManualReview` or post-reconnect retry can start another network call; on that edge (`RateLimited -> Publishing`, or owner-resolution attempt edge) U5 consumes exactly one fresh single-use Authorization for the same still-Active Approval/version/hash and increments `attempt` once, so `attempt` is capped at 3. When attempts reach 3 or the error is non-retryable, the publication is `Failed` with non-blank `failureCode` and `failureReason`, visible to the owner; attempt 3 or a non-retryable failure is terminal and no further retry is allowed (BR5.4, BR5.14).
7. If Instagram returns a revoked/expired token, the publication moves to `BlockedReconnect` with `failureCode TOKEN_REVOKED` and the connection moves to reconnecting; the banner appears and publishing stays blocked until reconnect (BR5.4, BR5.5). After the owner reconnects, a retry is allowed only while `attempt < 3`; it enters `Reconciling` without incrementing attempt or consuming an authorization, and the `Reconciling -> Publishing` retry edge then consumes one fresh Authorization under BR5.14 and increments attempt once; if the Approval was invalidated, content edited or project paused the retry is refused and the owner must re-approve through U4, with U5 never creating a ReviewItem or Approval. An owner retry after `Failed` is allowed only for a retryable failure and only while `attempt < 3`, on the same edge rule; a non-retryable failure or failure at attempt 3 stays Failed and requires a new approved content cycle through U4.
8. Publication outcomes are recorded as audit and metrics facts; failures are never silently dropped. U5 does not mark the U4 ContentItem published, edit the ReviewItem or create a new approval.

### W3 — Pull insights

1. A scheduled job or owner request calls `fetchInsights(projectId, since)` for a connected project. The pull reads native account-level and media-level insights from Instagram and stores `InsightSnapshot` rows with `level` (`account` with `publicationId` null, or `media` with `publicationId`), `providerObjectId`, explicit `windowStart`/`windowEnd`, `fetchedAt` and a unique `dedupeKey` (BR5.6, BR5.7).
2. Source stays explicit and limited to `instagram_native_insight` (reach/saves/comments/likes/shares/plays) and `instagram_story_link_click` (Story link clicks only where the endpoint supports them). Own `/go/<token>` redirect clicks are owned by U6 `ClickOut` and recorded by U6 through `MetricsPort.recordFact`; U5 never writes them into `InsightSnapshot` and never merges them into a universal per-post click metric. An account-level reading is never attributed to one publication without evidence (BR5.6).
3. Metrics are non-negative integers; a missing metric is absent, not zero. A repeated fetch of the same window/source/object is a no-op thanks to `dedupeKey`; newly recorded figures are reported to U7 only through U5's `MetricsPort.recordFact` call, never by U7 reading the table (BR5.7).
4. A disconnected/expired token blocks the pull and surfaces the reconnect banner (BR5.5).

### W4 — Webhook, comment and mention intake

1. `POST /api/webhooks/instagram` receives Meta events. U5 verifies `X-Hub-Signature-256` against the Meta app secret before parsing/any domain write; a missing/invalid signature is refused 401 as C12 requires and the refusal is audited, while no `Comment`, `DmMessage`, `InsightSnapshot` or `WebhookEvent` row is written (BR5.8).
2. After verification and before any write, U5 resolves the project from `entry[].id` through U1's `InstagramConnection` unique `providerAccountId` (C12). An account id that resolves to no project is refused 404 and audited with no domain row written. Once resolved, U5 computes the deterministic event key `providerEventId = sha256("ig-webhook:v1:" + projectId + ":" + entry[].id + ":" + field + ":" + value.id + ":" + normalized verb/action when present + ":" + entry[].time + ":" + canonicalStringify(value))` — identifying the event delivery/content rather than merely the underlying comment/message object — and records a `WebhookEvent` with `field` in `comments | messages | mentions`. A replay of the same event key is acknowledged 200, writes nothing and records no second comment/message/insight; a distinct later legitimate event for the same provider object (different verb, payload or time) has a different key and is processed (BR5.8).
3. A `comment`/`mention` creates a `Comment` with project-unique `providerCommentId`, `providerMediaId`, optional `publicationId` when matched, `authorRef`, plain-text `text` and `postedAt`, state `New`. Events outside Meta permissions or ad-originated events are out of scope and refused (BR5.9, BR5.8).
4. Comment text is stored as plain data and escaped at render; it is never logged with `authorRef`. The owner reviews comments in the console/U8 surface; state moves `New -> Reviewed -> Replied | Ignored`. No public reply is ever sent automatically: any public reply needs an approved U4 ReviewItem and consumed Authorization (BR5.9).

### W5 — DM conversation and approved reply

1. A verified `messages` webhook records an inbound `DmMessage` (`Received`, project-unique `providerMessageId`, plain-text `text`) and upserts the project-scoped `Conversation` for `participantRef`. An inbound message sets `lastInboundAt`, `windowExpiresAt = lastInboundAt + 24 hours`, state `Open` and reopens an expired conversation; a replayed message creates no second row (BR5.8, BR5.10, BR5.12).
2. When `now >= windowExpiresAt` the conversation is `WindowExpired`; any outbound send is refused `WINDOW_EXPIRED`. The 24-hour window is respected strictly; ad-originated exceptions are out of scope. The owner may close an `Open` or `WindowExpired` conversation (state `Closed`), after which outbound sends are refused; a new permitted inbound message reopens a `Closed` conversation to `Open` with a fresh 24-hour window (BR5.10).
3. U5 (with U3/U4 for drafting) prepares a DM reply draft. Qualification and response content become a U4 `ReviewItem` of kind `dm_reply` whose preview is the recipient and full response text including approved link(s)/listing(s); the owner approves or edits it in the Approvals surface. U5 never sends a draft until it is approved (BR5.11).
4. To send, U5 requires an approved U4 `ReviewItem` of kind `dm_reply`, requests and consumes a single-use Authorization with `action: reply` and `subjectId = Conversation.conversationId` bound to `(projectId, approvalId, contentHash, action, subjectId, version)` through `ApprovalGate.authorize` and U4's `consumeAuthorization` call, where `contentHash` is the recomputed `sha256("dm:v1:" + JSON.stringify({to, text}))` in literal to-then-text key order via shared `contracts/v1`, and requires only owner-approved links/listings in the response (BR5.11). A paused project, edited response, stale hash, expired/used authorization or non-open window refuses without calling Instagram.
5. Before sending, U5 writes a `Pending` outbound `DmMessage` row with `providerMessageId` null (nullable for outbound `Pending`/`RateLimited`/`Reconciling`/`ManualReview` and outbound `Failed`/`BlockedReconnect` without a provider id; required for inbound `Received` and outbound `Sent`), a project-unique `operationRef`, `attempt = 1` and a local deterministic `operationMarker = sha256("ig-dm-op:v1:" + projectId + ":" + operationRef)` truncated to 24 hex chars (log/audit correlation id only; never sent in or attached to approved text covered by `contentHash`). It calls `InstagramClient.sendDm` (contract C10) with a 30 s timeout. On success the row is `Sent` with `providerMessageId` and `sentAt`; on timeout, network failure, 5xx or unknown result it calls C10 `listRecentMessages(projectId, conversationRef, since, until)` returning provider message id, conversationRef, sender/recipient refs, text and created_time with page limit max 20 because Meta Instagram Messaging exposes only the 20 most recent messages in a conversation (`complete` is false when the window cannot be fully observed within that 20-message visibility limit) within a 10-minute window; it matches by exact approved text, conversation/participant, timestamp window and not-already-claimed provider message id. Exactly one unclaimed match records `Sent` with that provider id/sentAt without sending again; a failed/incomplete/visibility-limited listing stays `Reconciling` with `failureCode RECONCILIATION_UNAVAILABLE` and never resends; multiple candidates or a claimed match enters `ManualReview` with `failureCode RECONCILIATION_AMBIGUOUS` and never resends; a complete clean listing with no match after the window enters `ManualReview` with `failureCode OUTCOME_UNKNOWN` and never resends because absence is not proof the message was not sent. ManualReview is owner-visible with recovery instructions: confirm existing message with its provider id (record Sent with providerMessageId/sentAt, no call) or explicitly request a new attempt under BR5.14 via an atomic state-conditional claim (`WHERE state='ManualReview'`): only one concurrent request transitions `ManualReview -> Pending`, increments `attempt` once and enqueues one job; duplicates are refused with no authorization consumption, no job and no call; the winner's worker consumes fresh authorization before sendDm and failure after claim sets `Failed` without resending. No unresolved outcome is ever automatically resent (BR5.12).
6. Rate limits set state `RateLimited` with `nextAttemptAt = now + retryAfterSeconds` and `failureCode RATE_LIMITED`; after `nextAttemptAt` passes, the rate-limited retry edge consumes one fresh single-use Authorization (BR5.14) and re-enters `Pending` with `attempt` incremented once. Only a rate-limit schedule, explicit owner retry of a definitive retryable `Failed` outcome (no message sent), explicit owner new attempt from `ManualReview`, or post-reconnect retry starts another network call; on that edge it consumes one fresh Authorization and increments `attempt` once while `attempt < 3`. Failure at attempt 3 or a non-retryable error sets `Failed` with non-blank `failureCode` and `failureReason` (terminal at attempt 3 or non-retryable, visible to the owner); an owner retry after Failed is allowed only for a definitive retryable failure while `attempt < 3` and enters `Reconciling` without incrementing attempt or consuming an authorization (the retry edge does both once). `TOKEN_REVOKED` sets `BlockedReconnect` and the connection reconnecting; post-reconnect retry enters `Pending` only while `attempt < 3` with one fresh Authorization for the same still-Active approval/version/hash and attempt incremented once (BR5.4, BR5.12, BR5.14).
7. The conversation outcome is recorded for learning: `qualified` true/false and `outcome` in `None | Qualified | NotQualified | LinkShared | Purchased | Declined` with optional `outcomeNote`; the figure is passed to U7 through `MetricsPort.recordFact`, and logs never contain unredacted customer data (BR5.11). A purchase itself is U6's sale, not U5's.

## State machines

### Publication

```mermaid
stateDiagram-v2
  [*] --> Pending : intent written with version, operationRef, local marker, attempt 1
  Pending --> Publishing : fresh authorization consumed, call starts
  Publishing --> Published : success or unique unclaimed provider-media match
  Publishing --> Reconciling : timeout or unknown result
  Reconciling --> Published : unique unclaimed provider-media match
  Reconciling --> Reconciling : listing failed or incomplete - RECONCILIATION_UNAVAILABLE - no resend
  Reconciling --> ManualReview : ambiguous/claimed match OR complete clean no match after window - no resend
  Publishing --> RateLimited : rate limit - failureCode RATE_LIMITED, nextAttemptAt = now + retryAfterSeconds
  RateLimited --> Publishing : now >= nextAttemptAt, attempt < 3, fresh authorization, attempt + 1
  RateLimited --> Failed : attempt 3 or non-retryable
  Publishing --> Failed : definitive non-retryable or attempt 3 failure
  Publishing --> BlockedReconnect : TOKEN_REVOKED
  ManualReview --> Published : owner confirms existing provider post id/permalink - no call
  ManualReview --> Publishing : explicit owner new attempt, attempt < 3, fresh authorization consumed, attempt + 1
  ManualReview --> Failed : owner confirms absent and attempt 3 or non-retryable
  Published --> [*]
  Failed --> [*] : terminal at attempt 3 or non-retryable
  Failed --> Reconciling : owner retry of definitive retryable failure, attempt < 3
  BlockedReconnect --> Reconciling : reconnect, attempt < 3
  BlockedReconnect --> Failed : attempt 3 or approval invalid
```

### Conversation

```mermaid
stateDiagram-v2
  [*] --> Open : first permitted inbound message
  Open --> WindowExpired : now >= windowExpiresAt
  WindowExpired --> Open : new permitted inbound message
  Open --> Closed : owner closes conversation
  WindowExpired --> Closed : owner closes conversation
  Closed --> Open : new permitted inbound message
```

### DmMessage

```mermaid
stateDiagram-v2
  [*] --> Received : verified inbound webhook
  [*] --> Pending : approved reply intent written, attempt 1
  Pending --> Sent : success or reconciliation match
  Pending --> Reconciling : timeout or unknown result
  Reconciling --> Sent : unique unclaimed provider-message match
  Reconciling --> Reconciling : listing failed/incomplete/visibility-limited - RECONCILIATION_UNAVAILABLE - no resend
  Reconciling --> ManualReview : ambiguous/claimed match OR complete clean no match after window - no resend
  Pending --> RateLimited : rate limit - nextAttemptAt = now + retryAfterSeconds
  RateLimited --> Pending : now >= nextAttemptAt, attempt < 3, fresh authorization, attempt + 1
  RateLimited --> Failed : attempt 3 or non-retryable
  Pending --> Failed : definitive non-retryable or attempt 3 failure
  Pending --> BlockedReconnect : TOKEN_REVOKED
  ManualReview --> Sent : owner confirms existing provider message id - no call
  ManualReview --> Pending : explicit owner new attempt, attempt < 3, fresh authorization consumed, attempt + 1
  ManualReview --> Failed : owner confirms absent and attempt 3 or non-retryable
  Sent --> [*]
  Failed --> [*] : terminal at attempt 3 or non-retryable
  Failed --> Reconciling : owner retry of definitive retryable failure, attempt < 3
  BlockedReconnect --> Pending : reconnect, attempt < 3, fresh authorization, attempt + 1
  BlockedReconnect --> Failed : attempt 3 or approval invalid
```

## Derived ER diagram

```mermaid
erDiagram
  Publication ||--o{ InsightSnapshot : media_readings
  Conversation ||--o{ DmMessage : contains
  Publication ||--o{ Comment : receives
  WebhookEvent ||--o| Comment : records
  WebhookEvent ||--o| DmMessage : records
```

## Derived rules summary

| Rule | Outcome |
|---|---|
| BR5.1 | One account per project; encrypted token; reconnect on expiry |
| BR5.2 | Publish only on consumed authorization + recomputed C10 hash + exact Publication version |
| BR5.3 | Write-before-send; uncertain outcome reconciles via C10 recent-media fields and never auto-resends; no evidence enters ManualReview |
| BR5.4 | Failures visible; bounded retries; rate-limit scheduling |
| BR5.5 | Broken connection blocks publishing and shows reconnect banner |
| BR5.6 | Insight sources and account/media levels stay separate |
| BR5.7 | Idempotent insight pulls; U7 gets figures via MetricsPort |
| BR5.8 | Signed, event-key idempotent, permission-limited webhooks; distinct events same object accepted |
| BR5.9 | Verified comment intake; no public reply without approval |
| BR5.10 | 24-hour DM window respected; no ad-originated exceptions |
| BR5.11 | DM reply only from approved response/link; record outcome |
| BR5.12 | Inbound/outbound DM idempotent; uncertain outcome reconciles via C10 recent-message fields and never auto-resends (ManualReview) |
| BR5.13 | Project-scoped; only Instagram caller; never approves or sells |
| BR5.14 | Failed/rate-limited/reconnect retry needs fresh single-use authorization and stays within 3 attempts |
