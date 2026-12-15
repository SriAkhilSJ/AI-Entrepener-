# Business Rules — U5 Instagram

```yaml
rules:
  - id: BR5.1
    statement: One professional account per project, with the token encrypted at rest, never logged, and re-authorised when it expires.
    category: constraint
    applies_to: Project, InstagramConnection, Publication, DmMessage
    trigger: connecting, reconnect or using an Instagram token for any call
    logic: IF a project connects an Instagram account THEN store exactly one professional account link per project with the token encrypted through U1 Vault and referenced by secret id, never returned to a client or written to a log; InstagramConnection is unique on providerAccountId so connecting an account already bound to another project is refused ACCOUNT_ALREADY_BOUND as C1 requires; IF the token fails verification or is expired or revoked THEN refuse the call, set the connection to reconnecting and block publishing until the owner reconnects
    violation: no Instagram call runs on a missing, expired, revoked or plaintext-logged token
    source: FR6.1

  - id: BR5.2
    statement: Publishing requires a consumed publish authorization bound to the exact approved content hash, recomputed from the C10 payload immediately before the call.
    category: authorization
    applies_to: Publication, U4 Authorization
    trigger: publishing an approved item to Instagram
    logic: IF publish is requested THEN request an Authorization from U4's ApprovalGate.authorize handoff with action publish and subjectId = ContentItem id for the still-Active Approval, verify the ContentItem current version/hash after locks, bind/check Publication.version equals the ReviewItem/ContentItem approved version and Publication.contentHash equals the recomputed contentHash from the shared contracts/v1 canonical C10 PublishInput (kind single_image -> image, sorted keys, media sorted by order with optional altText/firstComment/locationId included only when present) and refuse APPROVAL_STALE on mismatch; an existing Publication/operationRef is reused only when projectId + reviewItemId + version + contentHash match exactly, so a Publication can never be reused against a different content version; consume the single-use Authorization before any Instagram call through the U4 approvalGate module's consumeAuthorization(db, ownerId, authorizationId, tuple, options) call (the U4 implementation of C9 single-use consumption, since C9's interface lists request/approve/authorize only), which revalidates the exact tuple in the global lock order and sets consumedAt once; a paused, expired, reused or mismatched authorization is refused and Instagram is never called
    violation: no public post is published without an approved, hash-matched, single-use authorization
    source: FR6.2

  - id: BR5.3
    statement: A publication is written before it is sent and every retry reconciles through the C10 recent-media operation so the same item is never published twice.
    category: constraint
    applies_to: Publication
    trigger: creating a Publication or retrying/reconciling a publish attempt
    logic: IF publish begins THEN insert a Publication Pending row with a project-unique operationRef, version, contentHash and a deterministic LOCAL operationMarker (and publishing/confirming a provider post id enforces unique partial index publication(project_id, platform_post_id) WHERE platform_post_id IS NOT NULL so one provider post cannot be claimed by two Publications) (logged/audited correlation id only; it is never sent in or attached to the approved caption, firstComment or media payload covered by contentHash) BEFORE the network call; on timeout, network failure, 5xx or unknown result call the C10 reconciliation operation listRecentMedia(projectId, since, until) which reads provider-returned recent account media fields (provider media id, caption, media_type, media_product_type, permalink, timestamp) pages of max 50 within a 10-minute window (Meta does not guarantee a newly accepted post is immediately visible/consistent in that listing); match by exact approved caption, expected generated media type/product type, timestamp window and provider media id not already claimed by any Publication; exactly one unclaimed match records Published with that provider id/permalink without posting again; if the listing fails or returns incomplete pages remain Reconciling with failureCode RECONCILIATION_UNAVAILABLE and never resend; if more than one candidate or a match is already claimed by another Publication set state ManualReview with failureCode RECONCILIATION_AMBIGUOUS and never resend; if a complete clean listing has no match after the window set state ManualReview with failureCode OUTCOME_UNKNOWN and never resend because absence is not proof the post was not accepted; ManualReview shows owner-visible recovery instructions and an unresolved operation is never automatically resent; resolving ManualReview requires an atomic state-conditional claim WHERE state='ManualReview' AND attempt<3 so only one owner request transitions the row to Publishing, increments attempt once and enqueues exactly one U2 job, while a concurrent duplicate request is refused with no authorization consumption/no job/no call; owner confirm-existing records Published with provider id/permalink (unique per project, no call); explicit owner new attempt consumes fresh authorization on the winner's worker call edge and worker failure after claim sets Failed without resending (BR5.14); a Published publication is terminal
    violation: a retry or replay never creates a second platform post
    source: FR6.2

  - id: BR5.4
    statement: Publish failures are visible and retry-safe with bounded attempts, rate-limit scheduling and explicit failure states.
    category: policy
    applies_to: Publication
    trigger: publish attempt returns an error, timeout, rate limit or unknown result
    logic: IF a rate limit is returned THEN set state RateLimited with failureCode RATE_LIMITED and nextAttemptAt = now + retryAfterSeconds, never busy-loop, and re-enter Publishing only once nextAttemptAt has passed with a fresh consumed authorization while attempt < 3; IF a timeout (30 s), network failure, 5xx or unknown result occurs THEN treat the outcome as uncertain: enter Reconciling and never automatically resend, only reconcile via listRecentMedia as in BR5.3 (unique unclaimed match -> Published; unavailable/incomplete listing -> stay Reconciling RECONCILIATION_UNAVAILABLE; ambiguous/claimed or complete clean no match -> ManualReview OUTCOME_UNKNOWN/RECONCILIATION_AMBIGUOUS, no resend); IF a retry does run (after explicit RateLimited, explicit owner retry of a definitive retryable Failed, explicit owner resolution of ManualReview, or post-reconnect retry) increment attempt once before the network call, cap at 3, and consume its own fresh single-use U4 Authorization under BR5.2/BR5.14; IF attempts reach 3 or the failure is non-retryable THEN set state Failed with non-blank failureCode and failureReason, terminal for attempt 3, visible to the owner; IF the token is revoked THEN set BlockedReconnect with failureCode TOKEN_REVOKED and move the connection to reconnecting
    violation: a failed publish is never silently dropped or retried unboundedly
    source: FR6.2

  - id: BR5.5
    statement: An expired, revoked, disconnected or reconnecting connection blocks publishing and shows a reconnect banner until the owner reconnects.
    category: constraint
    applies_to: InstagramConnection, Publication, DmMessage
    trigger: any publish, insight read, comment read or DM send, or connection state change
    logic: IF the project's InstagramConnection is not connected (expired, revoked, reconnecting or disconnected) THEN block publish, DM and insight calls, expose a banner state for the console and require the owner reconnect flow to restore Connected; IF reconnect succeeds THEN clear the banner and allow the next authorized operation to proceed
    violation: a broken connection blocks public actions instead of failing silently or posting through a stale token
    source: FR6.5

  - id: BR5.6
    statement: Native media insights, Story link clicks and own /go redirect clicks are kept separate; account-level and media-level readings never merge and no universal per-post click metric exists.
    category: constraint
    applies_to: InsightSnapshot
    trigger: recording or reading an insight reading
    logic: IF an insight is recorded THEN level is account with publicationId null or level media with publicationId required; source is one of instagram_native_insight or instagram_story_link_click and is never merged across sources; own /go/<token> redirect clicks are U6 ClickOut facts recorded by U6 through MetricsPort.recordFact and are never written into InsightSnapshot or merged into a universal per-post click metric; metrics are non-negative integers and a missing metric is absent not zero; IF a reading is account-level THEN it is never attributed to one publication without evidence; only native media insights carry reach/saves/comments/likes/shares/plays
    violation: clicks or account-level changes are never presented as a proven per-post metric
    source: FR6.3

  - id: BR5.7
    statement: Insight pulls are idempotent by dedupe key, windows are explicit and figures reach U7 only through U5's MetricsPort recordFact call.
    category: policy
    applies_to: InsightSnapshot
    trigger: fetchInsights(projectId, since) runs on a schedule or on demand
    logic: IF insights are fetched THEN require a connected account, read since the given windowStart through windowEnd, store each reading with a unique dedupeKey covering project/level/source/provider object/window so a repeated fetch records no duplicate, and call MetricsPort.recordFact for each newly recorded figure; U7 never reads InsightSnapshot directly; a repeated fetch of the same window is a no-op returning the stored readings
    violation: no duplicate snapshot and no direct table access by U7
    source: FR6.3

  - id: BR5.8
    statement: Instagram webhooks are signature-verified and idempotent; invalid signatures write nothing and replays acknowledge without duplicates.
    category: validation
    applies_to: WebhookEvent, Comment, DmMessage
    trigger: POST /api/webhooks/instagram arrives
    logic: IF X-Hub-Signature-256 is missing or does not verify against the Meta app secret THEN refuse 401 as C12 requires and audit the refusal while writing no Comment, DmMessage, InsightSnapshot or WebhookEvent row; after verification resolve the project before any write from entry[].id through U1's InstagramConnection unique providerAccountId and refuse 404 with an audit entry and no domain row when the account resolves to no project; IF verified and resolved THEN record a WebhookEvent with project-scoped unique providerEventId, where providerEventId is a deterministic event key sha256('ig-webhook:v1:' + projectId + ':' + entry[].id + ':' + field + ':' + value.id + ':' + normalized verb/action when present + ':' + entry[].time + ':' + canonicalStringify(value)) identifying the event delivery/content rather than only the underlying comment/message object; a replayed identical event key returns acknowledged 200, writes nothing and emits no duplicate Comment, DmMessage, InsightSnapshot or event, while a distinct later legitimate event for the same provider object (different verb, payload or time) has a different key and is accepted; only Meta-permitted object fields comments, messages and mentions are accepted; ad-originated exceptions are out of scope and refused
    violation: an unsigned or replayed webhook never creates a second comment, message or reading
    source: FR11.3

  - id: BR5.9
    statement: Comments and mentions are stored only from a verified webhook or authenticated read for the same project, and no public reply is sent without an approved item and authorization.
    category: authorization
    applies_to: Comment
    trigger: receiving a comment or mention, or replying to one
    logic: IF a comment or mention is received THEN require a signature-verified webhook or authenticated Instagram read for the same project and a project-unique providerCommentId; store text as plain data escaped at render, never logged with authorRef; set state New -> Reviewed -> Replied or Ignored; IF a public reply is requested THEN it requires an approved U4 ReviewItem and consumed Authorization; U5 never auto-replies
    violation: no unverified comment is stored and no automatic public reply is sent
    source: FR6.4

  - id: BR5.10
    statement: DM automation works only where Meta permissions allow, and the ordinary 24-hour messaging window is respected.
    category: constraint
    applies_to: Conversation, DmMessage
    trigger: an inbound DM arrives or an outbound DM is attempted
    logic: IF an inbound permitted message arrives THEN set lastInboundAt, windowExpiresAt = lastInboundAt + 24 hours and state Open, reopening a WindowExpired or Closed conversation; IF now >= windowExpiresAt THEN state is WindowExpired and any outbound send is refused as WINDOW_EXPIRED; ad-originated exceptions are out of scope because paid ads are out of scope; the owner may close an Open or WindowExpired conversation (state Closed), after which outbound sends are refused until a new permitted inbound message reopens it
    violation: no outbound DM is sent outside an open permitted 24-hour window
    source: FR6.4

  - id: BR5.11
    statement: A DM reply uses only an approved response and approved link, bound to the whole-response hash, and qualifies the conversation for learning.
    category: authorization
    applies_to: Conversation, DmMessage, U4 Authorization
    trigger: sending a DM reply or updating conversation qualification
    logic: IF an outbound DM is created THEN require an approved U4 ReviewItem of kind dm_reply and a consumed single-use Authorization with action reply and subjectId = Conversation.conversationId bound to the exact project/contentHash/subjectId/version, where contentHash is sha256('dm:v1:' + JSON.stringify({to, text})) recomputed from the full response text and recipient; obtain the Authorization through U4 ApprovalGate.authorize and consume it through the U4 approvalGate module's consumeAuthorization call before each send/retry; the approved response must contain only owner-approved links/listings; a paused project, expired/reused authorization or edited response is refused; the conversation records qualified and outcome Qualified/NotQualified/LinkShared/Purchased/Declined with outcomeNote, and the owner may close an Open or WindowExpired conversation with a new permitted inbound message reopening it; never unredacted customer data in logs
    violation: no unapproved link or text is sent, and the conversation outcome is recorded for learning
    source: FR7.8

  - id: BR5.12
    statement: DM inbound and outbound messages are locally deduplicated and reconciled through C10 provider-returned fields; uncertain outcomes never auto-resend and unresolved ones enter ManualReview.
    category: constraint
    applies_to: DmMessage
    trigger: an inbound webhook or an outbound send attempt or retry
    logic: IF inbound THEN require a signature-verified webhook and project-unique providerMessageId, state Received; IF outbound THEN insert a Pending row with providerMessageId NULL (nullable until Sent), project-unique operationRef, deterministic LOCAL operationMarker (sha256('ig-dm-op:v1:' + projectId + ':' + operationRef) truncated to 24 hex chars; logged/audited correlation id only, never sent in or attached to approved text) and attempt 1 BEFORE the call; on timeout, network failure, 5xx or unknown result call C10 listRecentMessages(projectId, conversationRef, since, until) returning provider message id, conversationRef, sender/recipient refs, text and created_time, page limit max 20 because Meta Instagram Messaging exposes only the 20 most recent messages in a conversation (complete is false when the window cannot be fully observed within that visibility limit), within a 10-minute window; match by exact approved text, conversation/participant, timestamp window and provider message id not already claimed by any DmMessage; exactly one unclaimed match records Sent with that provider id/sentAt without sending again; if listing fails or is incomplete or visibility-limited remain Reconciling (providerMessageId may remain null) with failureCode RECONCILIATION_UNAVAILABLE and never resend; RateLimited also allows providerMessageId null; if multiple candidates or a claimed match set ManualReview (providerMessageId may remain null) RECONCILIATION_AMBIGUOUS and never resend; if a complete clean listing has no match after the window set ManualReview OUTCOME_UNKNOWN and never resend because absence is not proof the message was not sent; ManualReview is owner-visible with recovery instructions and is never automatically resent; resolving ManualReview requires an atomic state-conditional claim WHERE state='ManualReview' AND attempt<3 so only one owner request transitions the row to Pending, increments attempt once and enqueues exactly one U2 job, while a concurrent duplicate request is refused with no authorization consumption/no job/no call; owner confirm-existing records Sent with providerMessageId and sentAt without any call; explicit owner new attempt consumes fresh authorization on the winner's worker call edge and worker failure after claim sets Failed without resending (BR5.14); on rate limit set RateLimited with nextAttemptAt = now + retryAfterSeconds and re-enter Pending only after nextAttemptAt passes with a fresh consumed authorization; Sent requires providerMessageId and sentAt, Failed requires non-blank failureCode and failureReason and is terminal at attempt 3, TOKEN_REVOKED sets BlockedReconnect and moves the connection to reconnecting
    violation: a replay or retry never creates a second outbound message
    source: FR6.2

  - id: BR5.13
    statement: Every U5 record is project-scoped, U5 is the only Instagram caller and U5 never approves, sells, charges or performs an unapproved public action.
    category: authorization
    applies_to: Publication, InsightSnapshot, Comment, Conversation, DmMessage, WebhookEvent
    trigger: any read or write in U5
    logic: IF a record belongs to another project THEN answer NotFound; IF an operation would approve content, create a sale, charge a buyer or publish without a consumed U4 authorization THEN refuse it; only U5 calls the Instagram client; tokens and PII never appear in logs, responses or client bundles; the InsightSnapshot table is written only by U5
    violation: no cross-project read, no public action without approval, no secret leak
    source: FR11.2

  - id: BR5.14
    statement: A failed, rate-limited or reconnect-blocked publication or DM retry needs a fresh single-use authorization bound to the same approval and operationRef.
    category: authorization
    applies_to: Publication, DmMessage, U4 Authorization
    trigger: retrying a Publication or outbound DmMessage after Failed, RateLimited or BlockedReconnect, or retrying after reconnect
    logic: IF an explicit retry/new attempt is requested (owner retry of a definitive retryable Failed, explicit owner resolution action on ManualReview, RateLimited schedule, or post-reconnect retry), never automatic for an uncertain outcome, THEN keep the same Publication or DmMessage row and operationRef, allow it only when attempt < 3 and (for Failed) the recorded failure is a definitive retryable rejection with no public item created (non-retryable failure or 3 attempts stays Failed and requires a new approved content/reply cycle through U4), request a fresh Authorization through U4 ApprovalGate.authorize for action publish (subjectId = ContentItem id) or action reply (subjectId = Conversation.conversationId) against the still-Active Approval/version/hash, consume it through U4's consumeAuthorization only on the edge that starts the retry network call, increment attempt once immediately before that call, and refuse without calling Instagram if the Approval was invalidated, the content edited, the project paused or the authorization mismatched; from ManualReview the owner must first explicitly confirm the existing provider item (records Published/Sent with its provider id and no call) or explicitly authorize a new attempt under this rule; if attempt 3 has failed no retry is allowed and the owner must start a new approved content/reply cycle through U4, with U5 never creating a ReviewItem or Approval
    violation: no retry bypasses the single-use authorization gate and no retry exceeds three attempts
    source: FR10.6
```

## Summary

| Rule | In one line | Source |
|---|---|---|
| BR5.1 | One professional account per project; encrypted token; reconnect on expiry | FR6.1 |
| BR5.2 | Publish only on consumed authorization + recomputed C10 hash + exact Publication version | FR6.2 |
| BR5.3 | Write-before-send; uncertain outcome reconciles via C10 recent-media fields and never auto-resends; no evidence enters ManualReview | FR6.2 |
| BR5.4 | Failures visible; bounded retries; rate-limit scheduling | FR6.2 |
| BR5.5 | Broken connection blocks publishing and shows reconnect banner | FR6.5 |
| BR5.6 | Insight sources and account/media levels stay separate | FR6.3 |
| BR5.7 | Idempotent insight pulls; U7 gets figures via MetricsPort | FR6.3 |
| BR5.8 | Signed, event-key idempotent, permission-limited webhooks; distinct events same object accepted | FR11.3 |
| BR5.9 | Verified comment intake; no public reply without approval | FR6.4 |
| BR5.10 | 24-hour DM window respected; no ad-originated exceptions | FR6.4 |
| BR5.11 | DM reply only from approved response/link; record outcome | FR7.8 |
| BR5.12 | Local DM dedupe; uncertain outcome reconciles via C10 recent-message fields and never auto-resends; ManualReview atomic owner resolution | FR6.2 |
| BR5.13 | Project-scoped; only Instagram caller; never approves or sells | FR11.2 |
| BR5.14 | Failed/rate-limited/reconnect retry needs fresh single-use authorization and stays within 3 attempts | FR10.6 |
