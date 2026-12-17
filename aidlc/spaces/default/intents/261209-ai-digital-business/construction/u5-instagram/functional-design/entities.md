# Entities — U5 Instagram

The records U5 owns: the idempotent publication intent/result, insight snapshots (account and media kept separate), comment intake, DM conversations and messages. U1 owns `InstagramConnection` and the encrypted token; U5 reads and updates connection state only through U1's repository. Every U5 record carries `projectId`.

Sources: `inception/units-generation/unit-of-work.md` (U5 Instagram), `inception/requirements-analysis/requirements.md` (FR6, FR7.8, FR11.2-11.4), `inception/domain-design/components.md` (Publisher), and contracts C6, C9, C10, C12 in `inception/contract-design/contract-summary.md`.

```yaml
entities:
  - name: Publication
    description: The write-before-send intent row and result for one approved public post/carousel/reel.
    attributes:
      - {name: publicationId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: operationRef, type: string, required: true, unique: true, scope: project}
      - {name: reviewItemId, type: identifier, required: true}
      - {name: version, type: integer, required: true, min: 1}
      - {name: contentHash, type: string, required: true}
      - {name: kind, type: enum, required: true, values: [image, carousel, reel]}
      - {name: payload, type: map, required: true, shape: "C10 PublishInput canonical payload"}
      - {name: operationMarker, type: string, required: true}
      - {name: state, type: enum, required: true, values: [Pending, Publishing, Reconciling, RateLimited, ManualReview, Published, Failed, BlockedReconnect]}
      - {name: attempt, type: integer, required: true, min: 1, max: 3}
      - {name: platformPostId, type: string, required: false}
      - {name: permalink, type: string, required: false}
      - {name: failureCode, type: string, required: false}
      - {name: failureReason, type: string, required: false}
      - {name: nextAttemptAt, type: timestamp, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
      - {name: publishedAt, type: timestamp, required: false}
    constraints:
      - "operationRef is unique per project and written before any Instagram publish call; every retry/reconciliation uses the same operationRef"
      - "Published requires platformPostId, permalink and publishedAt; Failed requires non-blank failureCode and failureReason; BlockedReconnect requires failureCode TOKEN_REVOKED; RateLimited requires nextAttemptAt and failureCode RATE_LIMITED; ManualReview requires non-blank failureCode/failureReason (OUTCOME_UNKNOWN or RECONCILIATION_AMBIGUOUS) and is owner-visible with recovery instructions"
      - "unique partial index publication(project_id, platform_post_id) WHERE platform_post_id IS NOT NULL: one provider post id can be claimed by only one Publication per project; owner confirm-existing or reconciliation cannot assign the same platformPostId to two Publications"
      - "ManualReview resolution is an atomic state-conditional claim: in one transaction the owner resolution locks the row FOR UPDATE (or conditional UPDATE WHERE state='ManualReview' AND attempt<3) and rechecks Approval/version/hash, transitions only one winner from ManualReview to Publishing (or explicit owner new-attempt edge), increments attempt by one, and enqueues exactly one U2 job; a concurrent duplicate request sees state != ManualReview and is refused with no authorization consumption, no job and no Instagram call; the winner's worker consumes the fresh single-use Authorization on the call edge before the Instagram call, and any failure after claim sets Failed without resending"
      - "version is the exact approved ContentItem/ReviewItem version; reviewItemId + version + contentHash bind the Publication to one approved content version, and an existing Publication/operationRef is reused only when all three match (a different version creates a new intent and can never reuse or publish under the old Publication)"
      - "operationMarker is a local deterministic correlation id derived from projectId and operationRef (sha256('ig-publish-op:v1:' + projectId + ':' + operationRef) truncated to 24 hex chars); it is logged/audited only and is never sent in or attached to the caption, firstComment or media payload covered by contentHash. Reconciliation never assumes arbitrary provider metadata: it calls the C10 listRecentMedia operation (provider `GET /{ig-user-id}/media` fields id, caption, media_type, media_product_type, permalink, timestamp; max 50 items/page cursor traversal within the 10-minute window; Meta does not guarantee immediate consistency/visibility of a newly accepted post) and matches provider-returned media by exact approved caption, expected generated media type/product type, timestamp window and not-yet-claimed provider media id: exactly one unclaimed match records Published with that provider id/permalink without resending. A failed/incomplete listing stays Reconciling with failureCode RECONCILIATION_UNAVAILABLE and never resends; multiple/claimed match enters ManualReview with failureCode RECONCILIATION_AMBIGUOUS and never resends; a complete clean listing with no match after the window enters ManualReview with failureCode OUTCOME_UNKNOWN and never resends because absence is not proof the post was not accepted. An unresolved operation is never automatically resent; owner-facing recovery instructions explain how to confirm the existing post or explicitly start a new attempt under BR5.3/BR5.14"
      - "the contentHash is recomputed from the C10 payload via shared contracts/v1 before the first call and every retry; mismatch refuses APPROVAL_STALE and never calls Instagram"
      - "every network call (first attempt, controlled retry, rate-limited retry, owner retry after Failed, and retry after reconnect) consumes its own fresh single-use U4 Authorization via ApprovalGate.authorize + consumeAuthorization for the same Active approval/version/hash; retry is permitted only while attempt < 3"
      - "attempt starts at 1 and increments by one before each controlled retry network call, so attempt is at least 1 and at most 3; RateLimited sets nextAttemptAt = now + retryAfterSeconds, never busy-loops, and re-enters Publishing only after nextAttemptAt passes with a fresh authorization; once attempt 3 fails the publication is Failed with its recorded failureCode and failureReason and no further retry is allowed"
      - "a published publication is terminal; a retry cannot create a second platform post"

  - name: InsightSnapshot
    description: One native Instagram insight reading, account-level or media-level, with its source kept separate.
    attributes:
      - {name: snapshotId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: level, type: enum, required: true, values: [account, media]}
      - {name: publicationId, type: identifier, required: false}
      - {name: providerObjectId, type: string, required: false}
      - {name: source, type: enum, required: true, values: [instagram_native_insight, instagram_story_link_click]}
      - {name: metrics, type: map, required: true, shape: "{reach?: integer, impressions?: integer, saves?: integer, likes?: integer, comments?: integer, shares?: integer, plays?: integer, linkClicks?: integer}"}
      - {name: windowStart, type: timestamp, required: true}
      - {name: windowEnd, type: timestamp, required: true}
      - {name: fetchedAt, type: timestamp, required: true}
      - {name: dedupeKey, type: string, required: true, unique: true}
    constraints:
      - "level account has publicationId null; level media requires publicationId; an account-level reading is never attributed to one publication without evidence"
      - "source instagram_native_insight carries native reach/saves/comments/etc; source instagram_story_link_click carries Story link clicks only where the endpoint supports them; own /go/<token> redirect clicks are U6 ClickOut facts recorded by U6 through MetricsPort.recordFact and are never written into InsightSnapshot or merged into a universal per-post click metric"
      - "dedupeKey is unique so a repeated fetch or webhook records no duplicate snapshot"
      - "metrics values are non-negative integers; a missing metric is absent, never zero"

  - name: Comment
    description: One Instagram comment or mention received for a project's media.
    attributes:
      - {name: commentId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: providerCommentId, type: string, required: true, unique: true, scope: project}
      - {name: providerMediaId, type: string, required: false}
      - {name: publicationId, type: identifier, required: false}
      - {name: authorRef, type: string, required: true}
      - {name: text, type: string, required: true}
      - {name: kind, type: enum, required: true, values: [comment, mention]}
      - {name: postedAt, type: timestamp, required: true}
      - {name: receivedAt, type: timestamp, required: true}
      - {name: state, type: enum, required: true, values: [New, Reviewed, Replied, Ignored]}
    constraints:
      - "providerCommentId is unique per project so a replayed webhook or fetch records no second comment"
      - "text is stored as plain data and escaped at render; never logged with authorRef"
      - "a comment or mention is stored only from a signature-verified webhook or an authenticated Instagram read for the same project; no automatic public reply without an approved ReviewItem/Authorization"

  - name: Conversation
    description: One DM conversation with a participant, its messaging window, qualification and learning outcome.
    attributes:
      - {name: conversationId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: participantRef, type: string, required: true, unique: true, scope: project}
      - {name: state, type: enum, required: true, values: [Open, WindowExpired, Closed]}
      - {name: lastInboundAt, type: timestamp, required: true}
      - {name: windowExpiresAt, type: timestamp, required: true}
      - {name: qualified, type: boolean, required: true}
      - {name: outcome, type: enum, required: true, values: [None, Qualified, NotQualified, LinkShared, Purchased, Declined]}
      - {name: outcomeNote, type: string, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "windowExpiresAt is exactly 24 hours after lastInboundAt; state Open only while now < windowExpiresAt; state WindowExpired when the window has passed without a new inbound message"
      - "a new permitted inbound message updates lastInboundAt/windowExpiresAt and reopens an expired or closed conversation to Open; the owner may close an Open or WindowExpired conversation to Closed, after which outbound sends are refused until a new permitted inbound message reopens it"
      - "outcome is recorded for learning (Qualified/NotQualified/LinkShared/Purchased/Declined) and never contains unredacted customer data in logs"
      - "participantRef is project-scoped; another project's conversation is NotFound"

  - name: DmMessage
    description: One inbound or outbound DM, and the idempotent send intent/result for an approved reply.
    attributes:
      - {name: messageId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: conversationId, type: identifier, required: true}
      - {name: direction, type: enum, required: true, values: [inbound, outbound]}
      - {name: providerMessageId, type: string, required: false, unique: true, scope: project, description: "required for inbound Received and outbound Sent; nullable for outbound Pending/RateLimited/Reconciling/ManualReview and outbound Failed/BlockedReconnect where no provider id was received"}
      - {name: text, type: string, required: true}
      - {name: operationRef, type: string, required: false, scope: project, unique: true}
      - {name: operationMarker, type: string, required: false}
      - {name: reviewItemId, type: identifier, required: false}
      - {name: contentHash, type: string, required: false}
      - {name: state, type: enum, required: true, values: [Received, Pending, Reconciling, RateLimited, ManualReview, Sent, Failed, BlockedReconnect]}
      - {name: attempt, type: integer, required: false, min: 1, max: 3}
      - {name: failureCode, type: string, required: false}
      - {name: failureReason, type: string, required: false}
      - {name: nextAttemptAt, type: timestamp, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: sentAt, type: timestamp, required: false}
    constraints:
      - "providerMessageId is nullable in the schema; it is required for inbound Received messages (from a signature-verified webhook) and for outbound Sent messages, nullable for outbound Pending/RateLimited/Reconciling/ManualReview and for outbound Failed/BlockedReconnect where no provider id was received; when present it is unique per project so a replay creates no second message"
      - "an outbound DM is created only from an approved ReviewItem of kind dm_reply and a single-use Authorization action reply bound to the exact project/contentHash/subjectId/version, where subjectId is Conversation.conversationId and the full response hash is dm:v1 via shared contracts/v1"
      - "outbound send requires the conversation state Open (now < windowExpiresAt, 24-hour window), an approved link/listing in the approved response, and a write-before-send operationRef unique per project"
      - "outbound messages carry operationMarker as a local deterministic correlation id derived from projectId and operationRef (sha256('ig-dm-op:v1:' + projectId + ':' + operationRef) truncated to 24 hex chars); it is logged/audited only and is never sent in or attached to the approved message text covered by contentHash. Reconciliation calls C10 listRecentMessages (provider `GET /{conversation-ref}/messages` fields id, created_time, from, to, message; Meta Instagram Messaging exposes only the 20 most recent messages in a conversation, so response page limit is 20 and `complete` is false when the window/conversation cannot be fully observed within that 20-message visibility limit) and matches provider-returned messages by exact approved text, conversation/participant, timestamp window and not-yet-claimed provider message id: exactly one unclaimed match records Sent with that provider id/sentAt without sending again. A failed/incomplete/visibility-limited listing stays Reconciling with failureCode RECONCILIATION_UNAVAILABLE and never resends; multiple/claimed match enters ManualReview with failureCode RECONCILIATION_AMBIGUOUS and never resends; a complete clean listing with no match after the window enters ManualReview with failureCode OUTCOME_UNKNOWN and never resends because absence is not proof the message was not sent. An unresolved operation is never automatically resent; owner-facing recovery instructions explain how to confirm the existing message or explicitly start a new attempt under BR5.12/BR5.14"
      - "each outbound network call (first attempt, rate-limited retry, explicit owner retry of definitive retryable Failed, explicit owner new attempt from ManualReview, and retry after reconnect) consumes its own fresh single-use U4 Authorization via ApprovalGate.authorize + consumeAuthorization for the same Active approval/version/hash; retry is permitted only while attempt < 3; attempt starts at 1 and increments by one per explicit retry attempt; RateLimited sets nextAttemptAt = now + retryAfterSeconds and re-enters Pending only after nextAttemptAt passes with a fresh authorization"
      - "rate-limit scheduling uses nextAttemptAt; failed attempts record failureCode and failureReason; Sent requires providerMessageId and sentAt; inbound Received requires providerMessageId; outbound Pending/RateLimited/Reconciling/ManualReview and Failed/BlockedReconnect without a provider id allow providerMessageId null; Failed requires non-blank failureCode and failureReason; ManualReview requires non-blank failureCode/failureReason (OUTCOME_UNKNOWN or RECONCILIATION_AMBIGUOUS) and is owner-visible with recovery instructions; BlockedReconnect on TOKEN_REVOKED; attempt 3 failure is terminal"
      - "ManualReview resolution is an atomic state-conditional claim: the owner resolution transaction locks the DmMessage row FOR UPDATE (or conditional UPDATE WHERE state='ManualReview' AND attempt<3), rechecks Approval/version/hash, transitions only one winner from ManualReview to Pending for an explicit owner new attempt, increments attempt by one and enqueues exactly one U2 job; a concurrent duplicate request sees state != ManualReview and is refused with no authorization consumption, no job and no Instagram call; the winner's worker consumes the fresh single-use Authorization on the call edge before sendDm, and any failure after claim sets Failed without resending; owner confirm-existing records Sent with the provider message id and no call"
      - "outbound messages are locally deduplicated by operationRef; Instagram receives no provider idempotency key or metadata. Timeout, network failure, 5xx or unknown outcome reconciles via C10 listRecentMessages by provider-returned exact text/conversation/participant/timestamp/unclaimed provider id and is never automatically resent: unique unclaimed match records Sent; unavailable/incomplete/visibility-limited listing stays Reconciling RECONCILIATION_UNAVAILABLE; ambiguous/claimed or complete clean absence enters ManualReview and requires owner resolution"

  - name: WebhookEvent
    description: The dedupe record for one verified Instagram webhook object.
    attributes:
      - {name: eventId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: providerEventId, type: string, required: true, unique: true, scope: project, description: "deterministic event key, not a bare provider object id"}
      - {name: field, type: enum, required: true, values: [comments, messages, mentions]}
      - {name: receivedAt, type: timestamp, required: true}
      - {name: processedAt, type: timestamp, required: false}
    constraints:
      - "recorded only after X-Hub-Signature-256 verifies against the Meta app secret; an invalid/missing signature is refused 401 per C12 and audited while no Comment, DmMessage, InsightSnapshot or WebhookEvent row is written"
      - "the project is resolved before any write from entry[].id through U1's InstagramConnection (unique providerAccountId); an account id that resolves to no project is refused 404 and audited with no domain row written"
      - "providerEventId is a deterministic event key unique per project: sha256('ig-webhook:v1:' + projectId + ':' + entry[].id + ':' + field + ':' + value.id + ':' + normalized verb/action when present + ':' + entry[].time + ':' + canonicalStringify(value)); it identifies the event delivery/content, not merely the underlying comment/message object, so a replayed identical event returns acknowledged 200 with no duplicate row/event, while a later legitimate event for the same object (different verb, payload or time) has a different key and is accepted"
      - "only Meta-permitted events are accepted; no ad-originated exceptions"
```

## Summary

Six records. `Publication`, `InsightSnapshot`, `Comment`, `Conversation`, `DmMessage` and `WebhookEvent` make Instagram interaction idempotent, signature-verified, project-scoped and auditable. U5 is the only Instagram caller; it publishes only approved, hash-bound, authorized versions, keeps native account/media insights separate from Story and `/go` click sources, and respects the 24-hour DM window. U5 never approves, sells or charges.
