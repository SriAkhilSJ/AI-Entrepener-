# AI Entrepreneur — Contract Specification v1.0

The formal agreements across every boundary of the nine-unit system. Sources: `inception/units-generation/unit-of-work.md`, `inception/units-generation/unit-of-work-dependency.md`, `inception/domain-design/components.md`, `inception/requirements-analysis/requirements.md`.

Every business boundary is an in-process typed interface over an owned table, except the two outbound provider integrations, the inbound webhook surface and U9's operational interfaces. **There is no public API in version one.**

Contract count: **16** — 11 between units, 3 outbound external integrations, 2 inbound external surfaces.

## Contracts Table

| # | Provider Unit | Consumer | Mechanism | Owner |
|---|---|---|---|---|
| C1 | U1 Foundation | U2–U9 | Typed repository + shared schema (`projectId` required) | U1 |
| C2 | U1 Foundation | U1–U9 | Typed append call (`Chronicle.append`) | U1 |
| C3 | U1 Foundation | U2, U5, U6 | Typed secret read (`Secret.get`) | U1 |
| C4 | U2 Runtime | U3, U4, U5, U6, U7 | Typed interface (`ProviderHub.complete` / `.generate`) | U2 |
| C5 | U2 Runtime | U2, U4, U5, U6, U7 | Typed interface + transaction (`Ledger.reserve` / `.settle` / `.release`) | U2 |
| C6 | U2 Runtime | U4, U5, U6, U8 | Typed interface (`MediaStore`) | U2 |
| C7 | U2 Runtime declares / U7 implements | U3, U5, U6, U8 | Typed port (`MetricsPort.recordFact` / `.readMetrics`) | U2 (declaration), U7 (implementation) |
| C8 | U3 Brain | U4 | Shared model (`Strategy`, creative brief) | U3 |
| C9 | U4 Content | U5, U6, U7 | Shared model + verification call (`Approval`) | U4 |
| C10 | U5 Instagram | External: Instagram | Outbound HTTPS; local intent dedupe on `operationRef`, no provider idempotency key; uncertain outcomes reconcile without resend | U5 |
| C11 | U6 Commerce | External: payment provider | Outbound HTTPS, owner-authorized, signature-verified callback | U6 |
| C12 | External: Instagram, payment provider | U5, U6 | Inbound webhook (signature-verified) | U5 (Instagram), U6 (payment) |
| C13 | U7 Learning | U4 | Shared model (`PlanChange` → `ReviewItem`) | U7 |
| C14 | U8 Console | U1–U7 | Typed commands and queries | U8 |
| C15 | U9 Operations | External: hosting and database | Backup / restore / migration job contract | U9 |
| C16 | U9 Operations | External: uptime monitor | Health and readiness endpoint | U9 |

**U9 has no business contract.** It owns no business record and no unit calls it at runtime; its two contracts (C15, C16) are operational and are listed because they cross the system boundary. Nothing in U1–U8 imports U9, which is why U9 sits last in the DAG.

## Per-Contract Specs

### C1 — Tenancy, identity, lifecycle and autonomy

Every call that reads or writes project data takes `projectId` as its first argument. The repository throws `MissingProjectScope` when it is absent or empty; there is no ambient current-project. Consumers ignore unknown fields.

```ts
type ProjectId = string & { readonly __brand: "ProjectId" };

interface ProjectRepo {
  get(projectId: ProjectId): Promise<Project | null>;
  list(): Promise<Project[]>;
  create(ownerId: string, input: CreateProjectInput): Promise<Project>;
  updateSettings(projectId: ProjectId, patch: ProjectSettingsPatch): Promise<Project>;
  setLifecycle(projectId: ProjectId, state: LifecycleState, reason: string): Promise<void>;
}

// FR1.3 — the exact vocabulary; no synonym is accepted.
type LifecycleState =
  | "Not Started"
  | "Initializing"
  | "Active"
  | "Working"
  | "Waiting for Approval"
  | "Waiting for Trigger"
  | "Paused"
  | "Error";

// FR12/FR13 — the exact vocabulary.
type AutonomyMode = "Advisory" | "Assisted" | "Autonomous";

interface Project {
  projectId: ProjectId;
  name: string;
  niche: string;
  businessModel: "affiliate" | "own_product" | "content" | "both";
  autonomyMode: AutonomyMode;
  lifecycle: LifecycleState;
  lifecycleReason: string;
  createdAt: string;            // ISO-8601 UTC
}

class MissingProjectScope extends Error {
  code = "MISSING_PROJECT_SCOPE";
  retryable = false;
}
```

**Rules:** `Paused` never deletes data and never disconnects Instagram. A move to `Error` records `lifecycleReason`. In `Advisory` the AI recommends only; in `Assisted` it prepares and waits for approval; in `Autonomous` it runs without a tap **but public actions still require an owner decision** — autonomy never relaxes C9. An Instagram account id is bound to exactly one project: `InstagramConnection` is unique on `providerAccountId`, and connecting an account already bound elsewhere is refused with `ACCOUNT_ALREADY_BOUND`. Timeout: 2 s. No retry.

### C2 — Audit

```ts
interface Chronicle {
  append(entry: {
    projectId: ProjectId | null;   // null only for portfolio-level events
    actor: "owner" | "system" | "worker";
    action: string;                // stable verb, e.g. "content.approved"
    subjectKind: string;
    subjectId: string;
    details?: Record<string, unknown>;
  }): Promise<void>;
}
```

**Failure behaviour:** append is write-once and never updated. A failed append fails the operation that caused it inside the same transaction where one exists; where it does not, the operation is refused rather than recorded silently. Timeout: 2 s.

### C3 — Secrets

```ts
interface SecretStore {
  get(projectId: ProjectId, kind: SecretKind): Promise<string>;  // decrypted, in memory only
  put(projectId: ProjectId, kind: SecretKind, value: string): Promise<void>;
  delete(projectId: ProjectId, kind: SecretKind): Promise<void>;
}
type SecretKind = "instagram_token" | "payment_key" | "provider_key";
```

**Failure behaviour:** a missing secret is `SecretMissing` and names the Settings row to fix; never an empty string. A secret value never appears in a log, an error, or a response. Timeout: 2 s.

### C4 — ProviderHub (quality-first, reservation-bound)

```ts
interface ProviderHub {
  complete(req: ModelRequest): Promise<ModelResponse>;
  generate(req: MediaRequest): Promise<MediaResponse>;
}

interface ModelRequest {
  projectId: ProjectId;
  capability: Capability;        // "reasoning" | "copy" | "image" | "video" | "search" | "render"
  operationRef: string;          // idempotency key, unique per logical operation
  qualityTarget: "best" | "good";
  costCeilingMinor: number;      // paise; the hub never dispatches above it
  input: unknown;
}

interface ModelResponse {
  reservationId: string;         // the reservation this call consumed
  provider: string;
  model: string;
  qualityEvidence: { score: number; basis: string; evaluatedAt: string };
  costActualMinor: number;
  overageMinor: number;          // 0 unless the provider charged above the reservation
  hardLimitBreached: boolean;    // true when costActualMinor > reservedMinor × 1.5
  usage: { inputTokens?: number; outputTokens?: number; units?: number };
  output: unknown;
}

type ProviderError =
  | { code: "PROVIDER_UNAVAILABLE"; retryable: true; provider: string }
  | { code: "CAP_REACHED"; retryable: false; cap: "portfolio_lifetime" | "project_daily"; remainingMinor: number }
  | { code: "QUALITY_BELOW_TARGET"; retryable: false; provider: string; score: number }
  | { code: "QUALITY_OVERRIDE_REQUIRED"; retryable: false; bestScore: number; candidateScore: number }
  | { code: "RESERVATION_REQUIRED"; retryable: false }
  | { code: "COST_CEILING_NOT_SUPPORTED"; retryable: false; provider: string; capability: Capability }
  | { code: "OVERAGE_UNACKNOWLEDGED"; retryable: false; projectId: ProjectId };
```

**Money binding (blocking issue 3).** The hub is the only caller of `Ledger.reserve`. Order is fixed: **reserve → dispatch → settle or release.** There is no dispatch without a successful reservation, and a request that reaches the hub without one is refused with `RESERVATION_REQUIRED`. The hub reserves `min(costCeilingMinor, estimate)` before the call and settles the actual after it.

**The 1.5× ceiling is enforced before dispatch, never by refusing to record money afterwards.** Where the provider supports a hard output limit (maximum tokens, maximum seconds, maximum images, a budget parameter), the hub sets it from the reservation so the charge cannot exceed the ceiling. Where a provider exposes no such limit, the hub refuses to dispatch an operation whose ceiling the reservation cannot cover (`COST_CEILING_NOT_SUPPORTED`), rather than discovering the overage afterwards.

**When the actual charge still exceeds the reservation.** The actual is **always** recorded, whatever its size — money that left the account is never left unrecorded. `settle` books the full actual against the portfolio lifetime and project daily totals, returns `overageMinor` and `hardLimitBreached`, and writes the matching audit events:

- any excess writes `OVERAGE` (with the delta and the provider reference);
- an excess above `reservedMinor × 1.5` additionally writes `HARD_LIMIT_BREACH`.

Either event pauses **billable operations and autonomous execution** for that project, moves it to `Waiting for Approval` with `lifecycleReason = "provider overage"`, and blocks new reservations until the owner acknowledges in the console. The cap totals therefore always equal what was actually spent, and profit calculations stay correct.

**Quality rule (enforcement).** Selection follows the configured order and the last measured quality score. A cheaper provider is chosen only when its score is equal to or higher than the best available. Cold start follows the configured order; a tie keeps the order. Any downgrade requires an owner-authorized `QualityOverride` recorded as a `ReviewItem` of kind `quality_override`; the hub returns `QUALITY_OVERRIDE_REQUIRED` instead of degrading.

**Verification condition (owner-mandated).** For every provider and capability, a test must prove that the provider-side usage limit actually bounds the **monetary** charge, not merely a usage metric: set a ceiling, run the largest permitted operation, and assert `costActualMinor ≤ costCeilingMinor`. A provider whose limit cannot be mapped to money fails the test and is treated as `COST_CEILING_NOT_SUPPORTED` for that capability. This test is part of Build and Test, not a manual check.

**Failure behaviour:** a provider failure surfaces as a typed error; the hub **never** falls back to a lower-quality provider. `CAP_REACHED` is returned before any call. Timeout per capability: reasoning 120 s, image 180 s, video 600 s, search 20 s, render 300 s. Retry: at most 2 attempts with jitter on `PROVIDER_UNAVAILABLE` only; never on a cap, quality or reservation error. Every retry reuses the same `operationRef` and therefore the same reservation.

### C5 — Ledger (the single money gate)

```ts
interface Ledger {
  reserve(projectId: ProjectId, estimateMinor: number, operationRef: string, expiresAt: string): Promise<Reservation>;
  reserveOverCap(projectId: ProjectId, estimateMinor: number, operationRef: string, expiresAt: string, auth: Authorization): Promise<Reservation>;
  settle(reservationId: string, actualMinor: number, providerRef: string): Promise<SettlementResult>;
  release(reservationId: string, reason: string): Promise<void>;
  readCaps(projectId: ProjectId): Promise<CapView>;
  acknowledgeOverage(projectId: ProjectId, reservationId: string, ownerNote: string): Promise<void>;
  resolveMoneyException(exceptionId: string, actualMinor: number, ownerNote: string): Promise<SettlementResult>;
  setPortfolioCap(newLimitMinor: number, note: string): Promise<CapView>;
}

interface Reservation {
  reservationId: string;
  operationRef: string;
  projectId: ProjectId;
  reservedMinor: number;
  expiresAt: string;             // sized to the capability: see the expiry rule below
}

interface SettlementResult {
  settledMinor: number;          // always the full actual the provider reported
  overageMinor: number;          // > 0 means `Waiting for Approval` was set
  hardLimitBreached: boolean;    // actual > reservedMinor × 1.5
  lateSettlement: boolean;       // true when the reservation had already expired
}

interface CapView {
  portfolio: { limitMinor: number; spentMinor: number; reservedMinor: number };
  projectDaily: { limitMinor: number; spentMinor: number; reservedMinor: number };
  asOf: string;
}

type MoneyError =
  | { code: "CAP_REACHED"; cap: "portfolio_lifetime" | "project_daily"; remainingMinor: number }
  | { code: "OVERAGE_UNACKNOWLEDGED"; projectId: ProjectId }
  | { code: "MONEY_EXCEPTION_OPEN"; projectId: ProjectId; exceptionId: string }
  | { code: "OVER_CAP_NOT_AUTHORIZED"; projectId: ProjectId };
```

**Rules:** `reserve` is idempotent on `operationRef` (same ref → same reservation). The portfolio lifetime total and the per-project daily total are checked and incremented in one transaction. **`settle` always records the actual charge, idempotently on `reservationId`** — a provider charge is never refused or truncated, because unrecorded spend corrupts both caps and the profit calculation.

**Reservation expiry never blocks booking.** The **hub computes** `expiresAt` — the ledger has no capability knowledge — as `now + capabilityTimeout × (maxAttempts + 1) + 5 minutes`, and passes it into `reserve`/`reserveOverCap`. Video therefore gets 35 minutes and reasoning 10. Expiry only returns the *reserved* amount to the cap; it never closes the booking path. A `settle` that arrives after expiry still books the full actual and returns `lateSettlement: true`. A renewal before each retry keeps a long operation inside its window.

**Dispatched-but-unsettled reconciliation never invents a cost.** Every dispatch writes an `operation` row in state `dispatched` before the provider call. A reconciliation job scans operations still `dispatched` after their window plus 10 minutes and reads the provider's usage record:

- usage record present → `settle` the actual;
- provider confirms the call was never charged → `release`;
- usage record unreadable → the operation becomes an open **`MONEY_EXCEPTION`**, `reserve` returns `MONEY_EXCEPTION_OPEN` for that project, and the project pauses until the owner resolves it with `resolveMoneyException(exceptionId, actualMinor, note)`. A dispatched operation is **never** released just because its cost is unknown, and zero is never assumed.

**Over-cap and cap raise (the two owner choices).** At a cap, `reserve` returns `CAP_REACHED`. The owner may then (a) authorize exactly one over-cap operation: `C14.authorizeOverCap` creates an `over_cap` authorization for a named `operationRef` and estimate, and `reserveOverCap` books that single reservation beyond the cap, writing an `OVER_CAP_AUTHORIZED` audit event — it does not change the default or unblock any other operation; or (b) raise the cap with `C14.setPortfolioCap`, which writes a `CAP_RAISED` audit event and returns the new `CapView`. Without an `over_cap` authorization, `reserveOverCap` returns `OVER_CAP_NOT_AUTHORIZED`.

**The `over_cap` authorization has no review item.** `authorizeOverCap` mints the authorization directly, with `approvalId = "over_cap:<operationRef>"` and `contentHash = sha256("over_cap:v1:<operationRef>:<amountMinor>")`, `action = "over_cap"`, `subjectId = operationRef`. `authorize()` is not used for this action and no `ReviewItem` is created; the owner's click in the console is the approval, and the audit event is the record. The tuple check still applies in full, so a different operation or amount cannot reuse it.

An overage is booked in full, tagged with the provider reference, audited as `OVERAGE`, and above 1.5× additionally as `HARD_LIMIT_BREACH`; either pauses billable operations and autonomous execution until the owner acknowledges, and `reserve` returns `OVERAGE_UNACKNOWLEDGED` meanwhile. The spending ceiling is enforced **before dispatch** (see C4), not by refusing to book money afterwards. The cap is ₹500 lifetime across the portfolio and ₹10/day per project — validation guards, not the quality target. `release` is mandatory on a failed or abandoned call.

### C6 — MediaStore

```ts
interface MediaStore {
  put(projectId: ProjectId, kind: MediaKind, bytes: Uint8Array, meta: MediaMeta): Promise<MediaObject>;
  get(projectId: ProjectId, mediaId: string): Promise<{ bytes: Uint8Array; meta: MediaMeta }>;
  delete(projectId: ProjectId, mediaId: string): Promise<void>;
  deliveryLink(projectId: ProjectId, mediaId: string, opts: { expiresInSeconds: number; maxDownloads: number }): Promise<{ url: string; expiresAt: string; maxDownloads: number }>;
}
type MediaKind = "image" | "carousel_slide" | "reel" | "product_file";
interface MediaMeta { contentType: string; bytes: number; ownerKind: string; ownerId: string; retentionDays?: number }
```

**Rules:** keys are `projects/<projectId>/<kind>/<mediaId>`; a read for a different project is `NotFound`. A delivery link expires after 7 days and 5 downloads, whichever comes first. Deleting a `product_file` with a delivered sale is refused. Timeout: 60 s.

### C7 — MetricsPort

```ts
interface MetricsPort {
  recordFact(fact: {
    factId: string;              // idempotency key
    projectId: ProjectId;
    kind: "impression" | "reach" | "click" | "sale" | "spend" | "comment" | "dm";
    occurredAt: string;
    payload: Record<string, unknown>;
  }): Promise<void>;
  readMetrics(projectId: ProjectId, range: { from: string; to: string }): Promise<MetricsView>;
}

interface MetricsView {
  asOf: string;
  measured: boolean;             // false = nothing recorded yet, not zero
  totals: { impressions: number; reach: number; clicks: number; sales: number; revenueMinor: number };
  daily: Array<{ date: string; impressions: number; clicks: number; sales: number; revenueMinor: number }>;
}
```

**Rules:** `recordFact` is idempotent on `factId`; a replay records nothing new. `readMetrics` is eventually consistent and carries `asOf`; an empty projection returns `measured: false`, rendered as "not measured yet". U7 never reads `InsightSnapshot`, `Publication`, `Sale` or `Ledger` directly. Timeout: 5 s.

### C8 — Strategy and creative brief

```ts
interface Strategy {
  strategyId: string;
  projectId: ProjectId;
  niche: string;
  audience: string;
  offer: { kind: "affiliate" | "own_product" | "content"; proposition: string };
  angle: string;
  sources: Array<{ url: string; title: string; accessedAt: string }>;
  createdAt: string;
}

interface CreativeBrief {
  briefId: string;
  strategyId: string;
  projectId: ProjectId;
  format: "single_image" | "carousel" | "reel";
  objective: string;
  keyMessage: string;
  callToAction: string;
  mustInclude: string[];
  mustAvoid: string[];
}
```

**Rules:** a brief always names the strategy it came from; a claim without a source is refused. Consumers ignore unknown fields.

### C9 — Approval and authorization (hash-bound)

```ts
interface ApprovalGate {
  request(item: ReviewItem): Promise<void>;
  approve(approvalId: string, contentHash: string, scheduledAt: string): Promise<Approval>;
  authorize(req: AuthorityRequest): Promise<Authorization>;
}

interface ReviewItem {
  itemId: string;
  projectId: ProjectId;
  kind: "content" | "listing" | "dm_reply" | "plan_change" | "niche_change" | "quality_override" | "refund";
  contentHash: string;           // sha256 of the exact public payload
  version: number;               // increments on every edit
  state: "Waiting" | "Approved" | "Rejected" | "Superseded";
  preview: Record<string, unknown>;
}

interface AuthorityRequest {
  projectId: ProjectId;
  approvalId: string;
  contentHash: string;
  action: AuthorityAction;       // "publish" | "sell" | "reply" | "refund" | "quality_override" | "over_cap"
  subjectId: string;             // the content, listing, conversation, sale or operation id
  amountMinor?: number;          // required for "refund" and "over_cap"; the exact bound amount
}

type AuthorityAction = "publish" | "sell" | "reply" | "refund" | "quality_override" | "over_cap";

interface Authorization {
  authorizationId: string;
  projectId: ProjectId;
  approvalId: string;
  contentHash: string;
  action: AuthorityAction;
  subjectId: string;
  amountMinor?: number;          // present for "refund" and "over_cap"
  version: number;
  expiresAt: string;             // 15 minutes
  singleUse: true;
}
```

**Binding rule (blocking issue 6).** An authorization is valid only for the exact tuple `(projectId, approvalId, contentHash, action, subjectId, version, amountMinor)`. `amountMinor` is compared for equality when present, so a refund approved for ₹X can never be presented as ₹Y. For a refund the review item's `contentHash` is computed over the canonical string `refund:<saleId>:<amountMinor>`, and `refund()` recomputes and compares it before any provider call. `authorize` re-reads the item and refuses with `APPROVAL_STALE` on any hash or version mismatch, `APPROVAL_SCOPE_MISMATCH` on a project, action, subject or amount mismatch, and `APPROVAL_NOT_ACTIVE` unless the state is `Approved`. A change to one version can therefore never authorize another. The authorization is single-use, expires in 15 minutes, and is consumed atomically by the receiving unit.

### C10 — Instagram (outbound, idempotent)

```ts
interface InstagramClient {
  publish(projectId: ProjectId, content: PublishInput, auth: Authorization, operationRef: string): Promise<{ publicationId: string; permalink: string }>;
  fetchInsights(projectId: ProjectId, since: string): Promise<InsightRow[]>;
  fetchComments(projectId: ProjectId, since: string): Promise<CommentRow[]>;
  sendDm(projectId: ProjectId, to: string, text: string, auth: Authorization, operationRef: string): Promise<{ messageId: string }>;
  // Reconciliation reads: only provider-returned fields; no custom metadata is attached to captions or messages.
  listRecentMedia(projectId: ProjectId, since: string, until: string, after?: string): Promise<RecentMediaPage>;
  // Meta Instagram Messaging exposes only the 20 most recent messages in a conversation; page limit max 20, complete=false when window exceeds that visibility limit.
  listRecentMessages(projectId: ProjectId, conversationRef: string, since: string, until: string, after?: string): Promise<RecentMessagePage>;
}

interface RecentMediaPage {
  items: Array<{ providerMediaId: string; caption: string | null; mediaType: "IMAGE" | "CAROUSEL_ALBUM" | "VIDEO"; mediaProductType?: string | null; permalink: string | null; timestamp: string }>;
  nextCursor: string | null;
  complete: boolean;
}
interface RecentMessagePage {
  items: Array<{ providerMessageId: string; conversationRef: string; fromRef: string; toRef: string; text: string | null; createdAt: string }>;
  nextCursor: string | null;
  complete: boolean;
}

// The one type both U4 and U5 hash. Defined in the shared `contracts/v1` module.
interface PublishInput {
  kind: "image" | "carousel" | "reel";
  caption: string;
  media: Array<{ mediaId: string; order: number; altText?: string }>;  // sorted by `order`
  firstComment?: string;
  locationId?: string;
}

// Canonical bytes hashed into `contentHash`:
//   sha256("publish:v1:" + JSON.stringify(payload, sortedKeys, media by order))
// `altText` is part of the payload. U4 computes the hash when the item is created
// or edited; U5 recomputes it immediately before publishing and refuses a mismatch
// with APPROVAL_STALE. Neither unit may serialize the payload any other way.

// DM: sha256("dm:v1:" + JSON.stringify({ to, text })) — the same rule for U4 and U5.
```

**Idempotency and reconciliation (blocking issue 5).** The intent row `(projectId, operationRef)` and its exact approved version/contentHash are written **before** the network call. Instagram's media/message APIs do not provide an arbitrary idempotency metadata field the caller can attach and later query, and the approved caption, firstComment, media and DM text are hash-bound and must not be altered; therefore the operation marker is a local log/audit correlation id only and is never embedded in provider content. On a timeout, network failure, 5xx or unknown result, the client never automatically posts/sends again; it reconciles through the explicit C10 reads. `listRecentMedia` reads the account's recent media via the provider API (`GET /{ig-user-id}/media?fields=id,caption,media_type,media_product_type,permalink,timestamp`), paginates at most 50 items per page over the 10-minute window with a 30 s timeout, and returns `complete` only when the returned pages traverse the window; **Meta API limitation:** the media listing is not guaranteed to show a newly accepted post immediately or consistently, and absence from a complete listing is not proof that a post was not created. `listRecentMessages` reads the conversation's recent messages via the provider API (`GET /{conversation-ref}/messages?fields=id,created_time,from,to,message`), page limit max **20** because **Meta's Instagram Messaging API exposes only the 20 most recent messages in a conversation**; `complete` is false when the window cannot be fully observed within that 20-message visibility limit (no guarantee of full conversation history), 30 s timeout. A match is exactly one provider item in that window whose provider-returned fields equal the approved text/caption and expected media type/product type or conversation/participant, whose provider id is not already claimed by another Publication/DmMessage. Exactly one unclaimed match marks the attempt complete with the existing provider id/permalink and no resend. A failed, incomplete or visibility-limited listing returns `RECONCILIATION_UNAVAILABLE`, leaves the intent in `Reconciling`, and never resends (only read-only reconciliation may retry). More than one candidate or a claimed match enters `ManualReview` with `RECONCILIATION_AMBIGUOUS` and never resends. A complete clean listing with no match after the window enters `ManualReview` with `OUTCOME_UNKNOWN` and never resends; absence does not authorize another public send. `ManualReview` is owner-visible with recovery instructions: the owner can confirm the existing provider post/message (record `Published`/`Sent` with its provider id, no call) or explicitly request a new attempt with the same `operationRef`, a fresh single-use authorization and one attempt increment under the unit's attempt<3 rules. An uncertain outcome is therefore never blindly duplicated; it is resolved by unique match or human confirmation.

**Failure behaviour:** local intent deduplication on `operationRef` is not provider-side idempotency — Instagram receives no idempotency key or custom metadata, so the caller must never assume a provider call is idempotent. A definitive rate-limit rejection returns `RATE_LIMITED` with `retryAfterSeconds`; the caller schedules `nextAttemptAt`, never busy-loops, and may retry under the unit's fresh-authorization/attempt<3 rules. A revoked token returns `TOKEN_REVOKED` and moves the project to a reconnect state. Timeout: 30 s. Any timeout, network failure, **5xx** or unknown result is an uncertain outcome: it is reconciled through the explicit C10 reads above and is **never automatically resent**; only a unique unclaimed match resolves Published/Sent, while unavailable/incomplete/visibility-limited/ambiguous listings or absence after a clean listing remain unresolved (ManualReview where applicable) and require owner resolution. Only these explicit paths may initiate another public call: (1) a definitive rate-limit schedule under `nextAttemptAt`; (2) an explicit owner retry after a definitive retryable `Failed` outcome where no public item was created; (3) an explicit owner-authorized new attempt from `ManualReview`; and (4) a retry after the owner reconnects from `BlockedReconnect` when approval/content is still valid — each keeps the same `operationRef`, consumes a fresh single-use Authorization and increments attempt under attempt<3 rules. There is no automatic retry on 5xx/timeout, and an uncertain outcome is never automatically resent; unresolved uncertain outcomes require owner resolution.

### C11 — Payment (outbound, owner-authorized)

```ts
interface PaymentClient {
  createCheckout(projectId: ProjectId, listingId: string, amountMinor: number, auth: Authorization): Promise<{ checkoutUrl: string; providerRef: string }>;
  refund(projectId: ProjectId, saleId: string, amountMinor: number, auth: Authorization): Promise<{ refundRef: string }>;
  verifyWebhook(rawBody: Uint8Array, signature: string): boolean;
}
```

**Financial authorization (blocking issue 4).** `createCheckout` requires an authorization with `action: "sell"` bound to the **listing's** approval and content hash, so a buyer can only ever buy a listing the owner approved. `refund` requires an authorization with `action: "refund"` bound to the sale and the amount, created when the owner approves that refund in the console. A missing, expired, reused or mismatched authorization is refused (`APPROVAL_SCOPE_MISMATCH`), and no provider call is made. A sale is recorded only after provider confirmation; `createCheckout` alone creates no sale. Amounts are integer paise. Timeout: 30 s.

### C12 — Inbound webhooks

```yaml
openapi: 3.1.0
info:
  title: Inbound webhooks
  version: v1
paths:
  /api/webhooks/instagram:
    post:
      summary: Instagram event (comment, mention, message)
      parameters:
        - in: header
          name: X-Hub-Signature-256
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [object, entry]
              properties:
                object: { type: string }
                entry:
                  type: array
                  items:
                    type: object
                    required: [id, time, changes]
                    properties:
                      id: { type: string, description: "Instagram account id" }
                      time: { type: integer }
                      changes:
                        type: array
                        items:
                          type: object
                          required: [field, value]
                          properties:
                            field: { type: string, enum: [comments, messages, mentions] }
                            value:
                              type: object
                              description: "The provider object; its `id` is the dedupe key."
                              properties:
                                id: { type: string, description: "comment id, message id or mention id" }
                                from: { type: object }
                                media: { type: object }
                                text: { type: string }
      responses:
        "200": { description: Accepted or already processed }
        "401": { description: Signature verification failed }
        "404": { description: Unknown Instagram account - audited with no domain row written }
  /api/webhooks/payment:
    post:
      summary: Payment provider callback
      parameters:
        - in: header
          name: X-Razorpay-Signature
          required: true
          schema: { type: string }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [id, event, payload]
              properties:
                id: { type: string }
                event: { type: string }
                payload: { type: object }
      responses:
        "200": { description: Processed or duplicate }
        "401": { description: Signature verification failed }
```

**Rules:** the signature is verified over the raw body before parsing. The project is resolved **before any write** from the account reference: an Instagram event's `entry[].id` is the account id, looked up in U1's `InstagramConnection` record, which is unique on `(providerAccountId)` and bound to exactly one project. **One Instagram account serves one project**: connecting an account already bound elsewhere is refused with `ACCOUNT_ALREADY_BOUND`, so `(projectId, "ig", value.id)` is unique by construction. A payment event resolves through the `providerRef` written by C11 on the checkout.

**Dedupe keys.** Instagram event identity is the deterministic event key `sha256("ig-webhook:v1:" + projectId + ":" + entry[].id + ":" + field + ":" + value.id + ":" + normalized verb/action when present + ":" + entry[].time + ":" + canonicalStringify(value))`, stored as `providerEventId`; it identifies the event delivery/content, not merely the underlying comment/message object, so a replayed identical event is discarded as duplicate while a later legitimate event for the same object (different verb, payload or time) has a different key and is processed. Payment uses `(projectId, "pay", event.id)`, and `id` is a required field: a body without it is rejected with 400 and audited rather than processed. A duplicate is acknowledged with `200`, writes nothing and emits no event. A body that fails verification is rejected with `401` and audited; an unknown Instagram account resolves to no project and is rejected with `404` and audited with no domain row. No retry is requested from the provider for a 4xx.

### C13 — Learning

```ts
interface LearningLoop {
  propose(change: PlanChange): Promise<{ reviewItemId: string }>;
}
interface PlanChange {
  projectId: ProjectId;
  scope: "offer" | "format" | "angle" | "niche";
  current: string;
  proposed: string;
  evidence: { decisionId: string; observed: string; expected: string };
  attempt: number;               // 1..3 before asking the owner
}
```

**Rules:** a niche change always creates a `niche_change` review item and is never applied without an approval. Every other change also becomes a review item, because nothing public changes without one. U7 reads `DecisionRecord` from U3; U3 never writes a `PlanChange`.

### C14 — Console commands

```ts
interface ConsoleCommands {
  createProject(input: CreateProjectInput): Promise<Project>;
  updateSettings(projectId: ProjectId, patch: ProjectSettingsPatch): Promise<Project>;
  runNow(projectId: ProjectId): Promise<{ jobId: string }>;
  decide(approvalId: string, decision: "approve" | "reject", contentHash: string, scheduledAt?: string): Promise<void>;
  authorizeRefund(projectId: ProjectId, saleId: string, amountMinor: number, note: string): Promise<Authorization>;
  authorizeOverCap(projectId: ProjectId, operationRef: string, estimateMinor: number, note: string): Promise<Authorization>;
  setPortfolioCap(newLimitMinor: number, note: string): Promise<CapView>;
  askBrain(projectId: ProjectId, question: string): Promise<{ answer: string; sources: Source[] }>;
  readProject(projectId: ProjectId): Promise<ProjectView>;
}
```

**Rules:** the console holds no business rule; every action is one of these commands. Every call is session-authenticated and owner-only. A mutation returns the new state so the screen can render it without a second read. `authorizeRefund` creates the refund authorization that C11 requires. `authorizeOverCap` mints a single-use `over_cap` authorization for exactly one named operation, with `approvalId = over_cap:<operationRef>` and no review item; using it writes `OVER_CAP_AUTHORIZED`, and it does not move the cap or unblock anything else. `setPortfolioCap` is the only way to change the ₹500 guard and is audited as `CAP_RAISED`. Timeout: 10 s for reads, 60 s for a command that starts a job.

### C15 — Backup and restore (U9)

```ts
interface BackupContract {
  backup(snapshotId: string): Promise<{ snapshotId: string; createdAt: string; bytes: number; checksum: string }>;
  verify(snapshotId: string): Promise<{ restorable: boolean; checkedAt: string }>;
  restore(snapshotId: string): Promise<{ restoredAt: string; tables: number }>;
  listRetained(): Promise<Array<{ snapshotId: string; createdAt: string }>>;
}
```

**Rules:** a snapshot is encrypted at rest and never contains a plaintext secret. Retention: 7 daily plus 4 weekly. A restore drill runs monthly and its result is audited; a failed drill raises an alert. A restore is owner-initiated only and is audited with the snapshot id. Timeout: 30 minutes for restore.

### C16 — Health and readiness (U9)

```yaml
openapi: 3.1.0
info:
  title: Operational endpoints
  version: v1
paths:
  /api/health:
    get:
      summary: Liveness — process is up
      security: []
      responses:
        "200":
          description: Alive
          content:
            application/json:
              schema:
                type: object
                required: [status, version]
                properties:
                  status: { type: string, enum: [ok] }
                  version: { type: string }
  /api/ready:
    get:
      summary: Readiness — database, storage and queue reachable
      security: []
      responses:
        "200":
          description: Ready
          content:
            application/json:
              schema:
                type: object
                required: [status, checks]
                properties:
                  status: { type: string, enum: [ok, degraded] }
                  checks:
                    type: object
                    additionalProperties: { type: string, enum: [ok, fail] }
        "503": { description: Not ready }
```

**Rules:** both endpoints are unauthenticated by design and expose no business data — no project id, no counts, no error detail. `/api/ready` fails with 503 when the database or storage is unreachable. A monitor polls them; an alert fires after 3 consecutive failures.

## Contract Ownership Rules

- Each spec is owned by the unit named in the table; only the owner changes its shape.
- **Additive only:** consumers ignore unknown fields; a new optional field is not a breaking change.
- **Breaking change:** needs a new version (`v2`), both sides updated in the same pull request, and an ADR. No in-place breaking change.
- **One error envelope** across units: `{ code, message, retryable, details? }`. A typed error class may extend it but never replaces it.
- **No cross-unit table writes.** A unit reads its own tables; anything else goes through the owning unit's interface.
- `projectId` is required on every project-scoped call and every media key; a missing scope throws rather than defaults.
- **The three business-critical contracts — C1 tenancy, C5 money, C9 approval — change only with the owner's explicit approval and an ADR.**
- Every billable operation is reservation-bound through C4 → C5; a direct provider call is a defect.
- Every public action is authorization-bound through C9; an unbound action is a defect.
- Interface versions live in code as `v1` types; this specification is updated in the same pull request as the change.
- **v1.0 is frozen** once approved: changes after freeze follow the breaking-change rule above.

## Open Questions

| Contract | Question | Default in force | Blocks |
|---|---|---|---|
| C7 | Weekly analysis window: rolling 7 days or calendar week? | Rolling 7 days | U7 |
| C10 | DM replies in `Autonomous` mode: auto-send or always approve? | Always approve (M1: nothing public without the owner) | U5, U8 |
| C11 | Own-product refund window: 7 or 14 days? | 7 days | U6 |

---

## Addendum — U7 Learning additive typed cross-unit ports (recorded before U7 code generation)

This addendum is additive only: it does not rewrite C9 or C13 and introduces no breaking change. It records the two typed cross-unit ports U7 consumes and the C13 preview/hash binding. Implemented in `src/foundation/content/reviewDesk.ts` (U4) and `src/foundation/project/repo.ts` (U1).

### U4 — additive `reviewDesk.getApprovalForItem` (C9 read accessor)

```ts
// src/foundation/content/reviewDesk.ts
getApprovalForItem(
  db: Db | Tx,
  projectId: string,
  itemId: string,
): Promise<Approval | null>;
```

- Read-only: performs no table writes and creates no Approval or Authorization.
- Validates `projectId` through U1 tenancy `scope(projectId)`. A non-uuid `itemId` returns `null` (same behaviour as `getApproval`/`getReviewItem`).
- Selects the `approval` row for the same `projectId` with `item_id = itemId` and `state = 'Active'`, ordered by `approval_id` ascending, limit 1; returns the mapped `Approval` or `null` when no Active approval exists.
- `Approval` is the existing C9 shape: `{ approvalId, projectId, itemId, version, contentHash, approvedAt, scheduledAt, state, invalidatedAt }`.
- U7 re-verifies the resolved approval with `reviewDesk.getApproval(db, projectId, approval.approvalId)` and checks exact `itemId`/`version`/`contentHash` before transitioning a PlanChange.
- U4 errors map to `ContentError` with the U4 `code`; U7 maps them into its closed code set and never approves or applies.

### U1 — additive `applyApprovedNicheChange` (C1 typed niche port)

```ts
// src/foundation/project/repo.ts
applyApprovedNicheChange(
  db: Db,
  ownerId: string,
  projectId: string,
  input: {
    niche: string;
    planChangeId: string;
    approvalId: string;
    contentHash: string;
  },
  options?: { now?: () => Date },
): Promise<{
  projectId: string;
  previousNiche: string;
  niche: string;
  changed: boolean;
  changedAt: string;
}>;
```

- Owner-owned project required: missing project, wrong owner or empty owner is `ProjectNotFound` (`NOT_FOUND`), no write.
- Niche is trimmed and must be 1..200 characters (`InvalidProjectInput`, code `INVALID_INPUT`); non-blank `planChangeId`, `approvalId`, `contentHash` required (`InvalidProjectInput`, code `INVALID_INPUT`).
- When the current `project.niche` differs: updates `project.niche` and `updated_at` once and appends one U1 audit entry `project.niche_changed` with subjectKind `project`, subjectId `projectId`, details `{ from, to, planChangeId, approvalId, contentHash }` in the same transaction; returns `changed: true` with the new ISO `changedAt`.
- When the niche is unchanged: performs no update and appends no audit; returns `changed: false` with `changedAt` = existing `updated_at` ISO.
- U1 does not inspect U4 itself; U7 verifies the exact Active Approval tuple (ReviewItem kind `niche_change` for scope `niche`, `subjectId = planChangeId`, exact version/contentHash; Approval `Active`, `itemId = reviewItemId`, exact version/contentHash) before calling this port.

### C13 — U7 proposal binding through U4 (unchanged shape, recorded for implementation)

- U7 calls U4 `submitReviewItem(db, projectId, { kind: 'plan_change' | 'niche_change', subjectId: planChangeId, preview, version: 1 }, { actor, now })` with preview exactly `{ proposed, current, scope, evidence: { decisionId, observed, expected } }`; `kind = 'niche_change'` when `scope === 'niche'`, else `'plan_change'`.
- `contentHash` is the shared `reviewContentHash(kind, preview)` from `src/shared/contracts/v1.ts` (`sha256(kind + ":v1:" + canonicalStringify(preview))`).
- U3 evidence is read only through `decisionStore.getDecision(db, projectId, decisionId)` / `listDecisions(db, projectId, { limit })`; U7 never writes U3, U4 or U1 tables directly (the only U1 write is through the typed `applyApprovedNicheChange` port), never approves a ReviewItem, never mints an Approval or Authorization, never publishes/sells/charges/reserves, and makes no paid model/search/provider call.

---

## Addendum — U8 Console additive typed cross-unit ports (recorded before U8 code generation)

This addendum is additive only: it does not rewrite C1–C16 and introduces no breaking change. U8 owns no business record and no table. Every screen read is composed through owning-unit typed query ports; every mutation is an owner-only `/api/console/*` BFF handler that parses auth/origin/Zod/ownership and delegates to the owning unit.

- **U1 (`src/foundation/project/repo.ts`, `src/foundation/auth/owner-profile.ts`):** additive `setAutonomyMode(db, ownerId, projectId, mode, { now? })` updates `project.autonomy_mode` and appends `project.autonomy_mode_changed` `{ from, to }` only when changed; read-only `readOwnerIdentity(db, ownerId)` returns `{ ownerId, email } | null` from the AccessGate `account` row and never selects the password hash. Existing `projectRepo` create/get/list/updateSettings/setLifecycle and audit page remain.
- **U2 (`src/foundation/provider/operations.ts`, `src/foundation/ledger/ledger.ts`, `src/foundation/ledger/caps-view.ts`, `src/foundation/provider/hub.ts`):** additive `previewOperation`, `confirmOperation`, `consumeOperationConfirmation`, `runNow`, `readProviderControls`, `switchProvider`, `readCapsView`. U2-owned additive table `operation_confirmation` stores the immutable W8 confirmed-operation snapshot (`provider`, `model`, `capability`, `quality_evaluation`, `estimate_minor`, `expected_benefit`, `target_id`, optional `over_cap_authorization_id`) plus sha256 `snapshot_fingerprint`, single-use `authorization_ref`, `issued_at`/`expires_at`/`consumed_at`; `consumeOperationConfirmation` re-previews and refuses `CONFIRMATION_STALE` on any change. U2-owned additive column `over_cap_authorization.expires_at` (15-minute TTL backfilled for existing rows; `authorizeOverCap` writes it; `reserve`/`reserveOverCap` refuse an expired authorization as `OVER_CAP_NOT_AUTHORIZED`; `readCapsView` derives `Active|Consumed|Expired`). Additive Hub `ModelRequest.confirmedOperation` verifies the snapshot against current selection and passes `overCapAuthorizationId` into the real reservation path before any provider dispatch. Existing `readCaps`, `setPortfolioCap`, `authorizeOverCap`, `choose`, `enqueue` remain.
- **U3 (`src/foundation/brain/researchDesk.ts`):** additive `ResearchDeskOptions.confirmedOperation` forwarded to every `hub.complete` call; behavior without it unchanged.
- **U4 (`src/foundation/content/reviewDesk.ts`, `src/foundation/content/renderService.ts`):** additive `authorizeRefund(db, ownerId, projectId, { saleId, amountMinor, reason }, options)` implementing the C14/C9 submit/approve/authorize chain; additive `retryRender(db, ownerId, projectId, contentItemId, options)` selecting local fallback and accepting optional `confirmedOperation`. Existing review/render functions remain.
- **U5 (`src/foundation/instagram/connection.ts`):** additive `connectInstagramWithToken`, `disconnectInstagram`, `readConnectionDisplay` (returns `tokenExpiry: null`; never returns the token). Existing connection functions remain.
- **U6 (`src/foundation/commerce/readModels.ts`):** additive safe read models `readPortfolioMoneySummary` and `readProjectSalesPanel` (no customer PII or provider raw payloads). Existing list functions remain the query primitives.
- **U7 (`src/foundation/learning/readModels.ts`):** additive `readCampaignRoi` (from U7-owned `learning_metric_fact` payloads carrying `campaignId`), `readPatternForDecision`, `proposeLatestDecisionPlanChange`. Existing weekly/playbook/experiment/owner-answer functions remain.
- **Canonical create deviation (review-requested):** `POST /api/console/projects` creates via U1 and optionally connects Instagram via U5 only; it never starts a first run. First run uses the W8 preview/confirm flow on the Project screen (`POST /api/console/run`).

---

## Addendum — U9 Operations operational contract resolution (recorded before U9 code generation)

This addendum is additive only and resolves how U9 implements C15/C16 without breaking existing tests or adding paid services/tables.

- **C16 `/api/health` legacy liveness shape (frozen by `tests/api/health.test.ts`):** existing `GET /api/health` keeps its exact four-key response `{ app, db, lastTickAt, version }` (200 when DB answers, 503 when DB unreachable) and adds no extra keys; the C16 liveness `status: "ok"` semantics are carried by existing `app: "ok"` + `db: "ok"` and version. `/api/ready` is the new readiness endpoint implementing the C16 `{ status: "ok"|"degraded", checks: { database, storage, queue } }` shape (200/503), unauthenticated and generic; `/api/health` remains unauthenticated and both expose no business data. Existing health tests are not modified.
- **C15 exact methods/signatures:** U9 provides `backup(snapshotId: string)` returning `{ snapshotId, createdAt, bytes, checksum }`, `verify(snapshotId: string)` returning `{ restorable: boolean, checkedAt: string }`, `restore(snapshotId: string)` returning `{ restoredAt, tables }`, and `listRetained()` returning `{ snapshotId, createdAt }[]` (through the U9 operations port over the standard Postgres logical dump + encrypted GitHub Actions artifact store; injectable DB/storage seams in tests). Restore timeout remains 30 minutes; restore excludes all `owner_session` rows before commit.
- **Safe backup manifest fields:** `{ snapshotId, createdAt, bytes, checksum, keyVersion, kind: 'daily'|'weekly' }` (no retention-class alias); encryption AES-256-GCM with `BACKUP_ENCRYPTION_KEY` key version; artifact storage cap 40 MB/snapshot and <= 12 stored including in-flight upload (480 MB < GitHub Free 500 MB).
- **C2 audit mapping and owner restore guard:** all operations append through U1's typed audit append (`appendAudit`) with `projectId: null`, `subjectKind: 'ops'`, `subjectId: snapshotId` (or stable alert key for alerts), closed actions `ops.backup_completed`, `ops.backup_failed`, `ops.restore_completed`, `ops.restore_failed`, `ops.drill_passed`, `ops.drill_failed`, `ops.alert_opened`, `ops.alert_resolved`; actor `owner` only after an owner-held `RESTORE_OWNER_TOKEN` constant-time check in the owner-only local restore CLI (never in GitHub Actions secrets), `system` for backup/drill/alert; append failure fails the operation and never reports unaudited success (restore audit commits with the restore/rollback otherwise). Alert after 3 consecutive health/readiness failures is provided by the owner-configured free external uptime/cron service (e.g., UptimeRobot/cron-job.org free) so GitHub Actions Free quota is reserved for backup, the independent 04:00 IST missed-backup watch (`ops-backup-watch`, daily artifact check), monthly drill and CI (monitor/keep-alive not a GitHub Actions schedule); external health alerts stay in the external service dashboard/contact and write no C2 audit rows, while `ops.alert_opened`/`ops.alert_resolved` C2 rows are written by repo-controlled jobs and optional owner-run `scripts/ops-monitor.mjs` with DB credentials. A refused/non-owner restore makes no business-data/restore change and appends only one `ops.restore_failed` audit row.


