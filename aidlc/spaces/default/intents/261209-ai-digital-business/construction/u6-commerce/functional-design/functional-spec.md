# Functional Specification — U6 Commerce

Source of truth for workflows and state machines. `entities.md` owns the data shape and `rules.md` the decision logic.

Stories implemented here: **US9.1** (sell through DMs — U6 supplies approved `/go` links/listing checkout path and records outcome-driving sales/clicks; U5 owns the DM send/window), **US10.1** (sell a product — listing, signed payment, delivery, refund, expiry/download limits, commission import, content deal; U2 owns money/ledger, U8 renders Sales panel), **US14.1** (protect my data — export/deletion/retention; U1 owns audit).

## Workflows

### W1 — Offer, listing approval and public preview

1. The owner creates an `Offer` for the project (kind `affiliate | own_product | content_deal`; own-product price is integer paise). U6 persists it project-scoped and audits.
2. For a listing, U6 creates/edits a `Listing` Draft/InReview with title, price, currency, what the buyer receives, checkout path/URL and optional same-project U2 MediaStore `product_file` media id. Any edit increments `version`, recomputes the canonical listing content hash through the shared `reviewContentHash('listing', preview)` helper, and sets state `InReview`.
3. The listing's preview (title, price, whatBuyerReceives, real checkout link, file visibility) is submitted into U4 ReviewDesk as a `ReviewItem` of kind `listing`; the owner approves it there (C9). U6 reads the Approved ReviewItem + Active Approval via the U4 reviewDesk typed accessors `getReviewItem(db, projectId, reviewItemId)` and `getApproval(db, projectId, approvalId)`, requires kind listing, state Approved, current version/contentHash and Approval state Active, and sets the Listing `Approved` (public). An unapproved or edited listing can never be shown as purchasable (BR6.1).
4. Public preview always shows the price, what the buyer receives and the real `/buy/<token>` checkout path/URL; missing fields refuse public display/checkout (BR6.1).

### W2 — Checkout and confirmed sale

1. Buyer opens the approved listing's checkout path. U6 requires `Listing.state = Approved` with current version/contentHash matching the U4 Approved ReviewItem (read via U4 `getReviewItem`/`getApproval`); it requests a U4 `Authorization` with action `sell`, subjectId `listingId`, contentHash `listing.contentHash` via the U4 `approvalGate.authorize(db, ownerId, req)` call, then consumes it via the U4 `approvalGate.consumeAuthorization(db, ownerId, authorizationId, tuple, options)` handoff (exact project/action/subject/version/hash/amount tuple) immediately before the provider call (BR6.2).
2. U6 calls C11 `PaymentClient.createCheckout(projectId, listingId, amountMinor, auth)` with a 30 s timeout, amount integer paise equal to listing price. U6 records a separate `Checkout` row in state `Pending` with unique `(provider, providerRef)`, listing id/version/hash, amount/currency and `expiresAt = createdAt + 30 minutes` (or earlier provider expiry checkpoint); createCheckout alone never creates a `Sale`. A Pending Checkout moves to `Expired` (sets `expiredAt`) when `now >= expiresAt` with no confirmed payment; it is a derived/read transition or maintenance job on checkout read/worker. Missing/expired/reused/mismatched authorization, paused project or non-approved listing refuses with no provider call (BR6.2).
3. `POST /api/webhooks/payment` receives provider callbacks. U6 verifies the raw body signature against the provider secret before parsing or writing; invalid/missing signature returns 401 and is audited with no domain row. A body without an event id is rejected 400 and audited (C12). After verification, U6 resolves project/listing/Checkout from `providerRef` before any domain write; a signed event whose `providerRef` matches no Checkout returns 404 with no domain row and a portfolio-level audit (`projectId` null). U6 records a payment `WebhookEvent` with unique `(projectId, providerEventId = event.id)` using `ON CONFLICT DO NOTHING`; a replay returns 200 with no second sale (BR6.3, BR6.13).
4. A confirmed payment event for a known Checkout (Pending or Expired) with matching amount/currency creates exactly one `Sale` in `Paid` (or `DeliveryPending` when a product file awaits delivery) linked to that Checkout (`Sale.checkoutId` unique; `Checkout.state = Confirmed`, `saleId`, `expiredAt` cleared), sets `paidAt`, providerPaymentId, one minimized Buyer reference. A late signed confirmed payment for an Expired Checkout is honored once so captured money is not lost; neither late nor replay creates a second Sale. Checkout state machine has `Pending -> Expired` on expiry and `Expired -> Confirmed` on late confirmed payment. ProviderPaymentId is unique. Amount/currency mismatch is refused and audited. The Sale records one C7 `MetricsPort.recordFact` kind `sale` with deterministic factId, amount/revenueMinor and no PII (BR6.3). A Paid sale without a Delivery is visibly `DeliveryPending` when read by U8/U7 (BR6.4). All state changes audit actor/time/project/reason (BR6.13). Payment refund webhook events use the same signature verification and WebhookEvent dedupe and follow W4 step 3 (BR6.5).

### W3 — Private delivery

1. For a Paid own-product Sale with a product file, U6 creates one `Delivery` `Issued` with `expiresAt = issuedAt + 7 days`, `maxDownloads = 5`, `downloadCount = 0`, linked to the same-project U2 MediaStore `product_file` media id. The buyer receives only the private link from `MediaStore.deliveryLink(projectId, mediaId, { expiresInSeconds: 7 days, maxDownloads: 5 })`; no public URL is generated (BR6.4).
2. On each download U6 checks the Delivery state, expiry and count; a valid download increments `downloadCount`, sets `lastDownloadAt`, moves to `Downloaded` (or `Exhausted` when count = 5), and returns the file via MediaStore. A request at/after expiry marks `Expired` and refuses; a count at 5 marks `Exhausted` and refuses; a revoked delivery refuses. A link is never valid across projects.
3. Deleting a `product_file` with a delivered sale is refused (C6). A Paid sale remains visibly `DeliveryPending` until delivery is issued/downloaded; U8 shows that state (BR6.4).

### W4 — Refund

1. The owner initiates a refund for a named Sale and amount through the console command `authorizeRefund`/U4 approval flow; U4 `authorizeRefund`/ApprovalGate mints the single-use Authorization with action `refund`, subjectId `saleId`, amountMinor and contentHash `sha256('refund:<saleId>:<amountMinor>')` from the Approved refund ReviewItem. U6 never mints a refund authorization and the AI/automation never issues a refund (BR6.5).
2. On owner refund execution, U6 receives that existing `authorizationId` and consumes it only via U4 `approvalGate.consumeAuthorization(db, ownerId, authorizationId, tuple, options)` (exact tuple, single-use, hash recomputed) before calling C11 `PaymentClient.refund(projectId, saleId, amountMinor, auth)` with a 30 s timeout; U6 never calls `approvalGate.authorize` for refunds. Missing/expired/reused/mismatched/unapproved/paused is refused and no provider call is made; U6 records a `Refund` `Requested/Processing` linked to the named Sale and amount, provider inherited from Sale (BR6.5).
3. A definitive provider rejection records `Failed` with `failureCode`. Timeout/network/5xx/unknown keeps the Refund in `Processing` and reconciles by `providerRefundId`/provider lookup before any retry; no new refund authorization/attempt is allowed while a Processing refund is unresolved. A signed provider refund webhook/result (`POST /api/webhooks/payment`, raw signature verified, payment WebhookEvent deduped on project+event id) resolves the project/Sale from `providerRef`/`providerPaymentId` and records/reconciles one Refund for `providerRefundId` (provider dedupe) as `Succeeded` — creating a Succeeded Refund directly if no Requested row exists or updating the existing Requested/Processing row — increments `Sale.refundedMinor` without exceeding `amountMinor`, and sets `Sale.state = Refunded` when fully refunded or `PartiallyRefunded` when partial. A mismatch target/amount is never applied to another sale. The reversal is visible through U6's Shop query port to U8/U7 (updated Sale.state/refundedMinor/net figures); no new C7 kind is invented (BR6.5).

### W5 — Affiliate links, tracked clicks and commission imports

1. For an affiliate Offer, the owner creates an `AffiliateLink` manually (supplies target URL when the program has no API) or API-assisted. U6 validates an absolute http/https target URL, mints an unguessable globally unique token and stores the active link; no secret credential is stored in the token/URL (BR6.6).
2. `GET /go/<token>` resolves the active link; an unknown/inactive token returns 404 with no click row. A valid request records one `ClickOut` with projectId, linkId, token, occurredAt and source `own_go_redirect` (no raw IP/user-agent/PII), emits one C7 `MetricsPort.recordFact` kind `click` with deterministic factId and source `own_go_redirect`, and redirects (302) to targetUrl (BR6.6). These clicks stay separate from Instagram native/Story insights (U5 owns InsightSnapshot).
3. The owner imports a commission report (program report or owner CSV). Each row carries source, status `estimate | confirmed`, integer amountMinor >= 0, currency and rowRef. U6 validates rows, rejects/flags malformed rows, dedupes on `(projectId, rowRef)` so re-import writes nothing new; estimate rows never count as confirmed income and emit no confirmed fact; confirmed rows may emit confirmed commission/revenue facts via C7. Import totals/rows are returned and audited (BR6.7).

### W6 — Content-creation deal

1. The owner creates a `ContentDeal` with non-blank clientRef/title, non-empty deliverables, amountMinor integer paise and currency; state `Draft -> Active`. Each deliverable records approval metadata. Deliverables submitted set `DeliverablesSubmitted`; only when every deliverable is approved does the deal become `Approved` (BR6.8).
2. The owner records payment confirmation manually (`ownerConfirmedPayment = true`, `ownerConfirmedAt` at owner action) moving the deal to `Paid` and then `Completed`; no automated invoice is generated/sent in v1. Every transition is audited; a deal cannot become Paid without owner confirmation (BR6.8).

### W7 — Customer data export, deletion and retention

1. Retention policies: one active `RetentionPolicy` per `(projectId, dataType)` defines dataType, retentionDays (>=1) and action `delete | anonymize | retain_financial`. Sale/refund/profit records use `retain_financial` (minimized financial record); buyer contact, DM conversation, comment author and click meta use delete/anonymize. Backups follow the same policy as live data (U9 consumes it) (BR6.9).
2. An owner creates a `DataRequest` for a project and subjectRef, kind `export` (requires format `json | csv`) or `deletion`. Export gathers only the same project + subjectRef's customer data, produces the named-format result reference, sets `ExportReady/Completed`, and audits; another project/subject is never included (BR6.10).
3. Deletion removes/anonymizes customer PII: `Buyer` contact fields (buyerRef/email/name) become placeholders with `anonymizedAt`; non-financial customer data subject to delete/anonymize is removed or anonymized; private delivery links tied to the deleted customer are revoked/expired as appropriate. `Sale`/`Refund` records are retained in minimized form (saleId, listing id, amounts, timestamps, non-identifying buyerId, refunded amounts) for the financial record; the request is `Completed` and one audit entry records requestId/kind without PII. Failure sets `Failed` with errorCode and no silent partial loss (BR6.10).
4. Every U6 read/write is project-scoped; logs, errors, audit details and exported bundles contain no secrets or customer records beyond the owner-requested export; every external call uses U2 MediaStore / C11 / C7 / U4 ports with only project-scoped data (BR6.11).

## State machines

### Listing

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> InReview : submit fields/preview
  InReview --> Approved : owner approves exact version/hash in U4
  InReview --> InReview : edit - version+1 hash recomputed
  Approved --> InReview : edit - version+1 hash recomputed
  Approved --> Archived : owner archives
  Archived --> [*]
```

### Checkout

```mermaid
stateDiagram-v2
  [*] --> Pending : createCheckout returns providerRef, expiresAt = createdAt + 30m (or provider expiry)
  Pending --> Confirmed : signed confirmed payment webhook creates one Sale
  Pending --> Pending : replayed/mismatched webhook - no second Sale
  Pending --> Expired : now >= expiresAt without confirmed payment - expiredAt set
  Expired --> Confirmed : late signed confirmed payment webhook - one Sale, captured money honored
  Confirmed --> [*]
  Expired --> [*] : remains Expired if never paid
```

### Sale

```mermaid
stateDiagram-v2
  [*] --> Paid : signed confirmed payment webhook creates Sale for known Checkout
  Paid --> DeliveryPending : product file pending delivery
  Paid --> Delivered : no file / delivery issued
  DeliveryPending --> Delivered : private delivery issued
  Paid --> PartiallyRefunded : provider-confirmed partial refund
  Paid --> Refunded : provider-confirmed full refund
  DeliveryPending --> PartiallyRefunded : provider-confirmed partial refund
  DeliveryPending --> Refunded : provider-confirmed full refund
  Delivered --> PartiallyRefunded : provider-confirmed partial refund
  Delivered --> Refunded : provider-confirmed full refund
  PartiallyRefunded --> Refunded : provider-confirmed full remaining refund
```

### Delivery

```mermaid
stateDiagram-v2
  [*] --> Issued : paid sale + 7 days + max 5 downloads
  Issued --> Downloaded : first download
  Downloaded --> Downloaded : downloadCount < 5
  Issued --> Exhausted : downloadCount = 5
  Downloaded --> Exhausted : downloadCount = 5
  Issued --> Expired : now >= expiresAt
  Downloaded --> Expired : now >= expiresAt
  Issued --> Revoked : privacy deletion/owner revoke
  Downloaded --> Revoked : privacy deletion/owner revoke
  Exhausted --> [*]
  Expired --> [*]
  Revoked --> [*]
```

### Refund

```mermaid
stateDiagram-v2
  [*] --> Requested : owner console authorizeRefund authorization + provider call
  [*] --> Succeeded : provider-reported signed refund webhook matched to Sale and providerRefundId deduped
  Requested --> Processing : provider accepted
  Requested --> Succeeded : provider-confirmed providerRefundId
  Requested --> Failed : definitive provider rejection - failureCode
  Processing --> Succeeded : provider-confirmed providerRefundId
  Processing --> Failed : definitive provider rejection - failureCode
  Processing --> Processing : uncertain timeout/network/5xx - hold and reconcile before retry
  Succeeded --> [*]
  Failed --> [*]
```

### ContentDeal

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Active : owner activates
  Active --> DeliverablesSubmitted : deliverables submitted
  DeliverablesSubmitted --> Approved : every deliverable approved
  Approved --> Paid : ownerConfirmedPayment=true + ownerConfirmedAt
  Paid --> Completed : owner completes
  Draft --> Cancelled : owner cancels
  Active --> Cancelled : owner cancels
  DeliverablesSubmitted --> Cancelled : owner cancels
```

### DataRequest

```mermaid
stateDiagram-v2
  [*] --> Requested
  Requested --> ExportReady : export json/csv produced
  ExportReady --> Completed : exported
  Requested --> Completed : deletion completed and audited
  Requested --> Failed : processing error with errorCode
  ExportReady --> Failed : delivery error
  Completed --> [*]
  Failed --> [*]
```

## Derived ER diagram

```mermaid
erDiagram
  Offer ||--o{ Listing : offers
  Offer ||--o{ AffiliateLink : links
  AffiliateLink ||--o{ ClickOut : redirects
  Listing ||--o{ Checkout : checked_out
  Checkout ||--o| Sale : confirms
  Buyer ||--o{ Sale : buys
  Sale ||--o| Delivery : delivers
  Sale ||--o{ Refund : refunded_by
  Offer ||--o{ CommissionImport : imports
  Offer ||--o{ ContentDeal : deals
  Project ||--o{ RetentionPolicy : governs
  Project ||--o{ DataRequest : requests
  Project ||--o{ WebhookEvent : dedupes
```

## Derived rules summary

| Rule | Outcome |
|---|---|
| BR6.1 | Approved version/hash listing shows price, what buyer gets, real checkout link |
| BR6.2 | Checkout requires consumed single-use sell auth; createCheckout is not a sale |
| BR6.3 | Sale only from signed confirmed payment webhook; replay no duplicate |
| BR6.4 | Private delivery 7 days/5 downloads; paid-undelivered visible |
| BR6.5 | Refund through owner refund auth + provider report; reverses named sale |
| BR6.6 | Affiliate `/go` links tracked; own_go_redirect click source separate |
| BR6.7 | Commission import separates confirmed vs estimates and dedupes |
| BR6.8 | Content deal deliverables/approval/owner-confirmed payment; no auto invoice |
| BR6.9 | Customer data minimized, project-scoped, retained, never logged |
| BR6.10 | Same-subject export; deletion anonymizes PII and keeps audited financial records |
| BR6.11 | Project-scoped; MediaStore/C11/C7/U4 ports; no secret/PII leak |
| BR6.12 | DM sales share only approved `/buy`/active `/go` links; U5 owns DM send/window; C7 facts feed learning |
| BR6.13 | Every public action audited with actor/time/project/reason; no unauthorized public action |
