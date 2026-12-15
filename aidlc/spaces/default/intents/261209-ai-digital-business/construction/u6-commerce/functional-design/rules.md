# Business Rules — U6 Commerce

```yaml
rules:
  - id: BR6.1
    statement: A listing is public only when approved for its exact version and content hash, and always shows price, what the buyer receives and the real checkout link.
    category: authorization
    applies_to: Listing, U4 ReviewItem, U4 Approval
    trigger: creating, editing, publishing or checking out a listing
    logic: IF a listing is shown publicly or checkout is requested THEN require state Approved and current version/contentHash matching an Approved U4 ReviewItem of kind listing + Active Approval; preview must show title, formatted priceMinor, whatBuyerReceives and real checkoutPath/URL; any edit increments version, recomputes canonical listing contentHash via shared reviewContentHash and returns to InReview; a public listing missing any required preview field is refused
    violation: an unapproved, edited or incomplete listing is never shown as purchasable
    source: FR7.2

  - id: BR6.2
    statement: Checkout creation requires a consumed single-use sell authorization bound to the listing's approval, version and content hash.
    category: authorization
    applies_to: Listing, Sale, U4 Authorization
    trigger: buyer starts checkout for a listing
    logic: IF checkout is requested THEN request a U4 Authorization via ApprovalGate.authorize with action sell, subjectId listingId, contentHash = listing.contentHash for the still-Active Approval; consume it via consumeAuthorization before calling C11 PaymentClient.createCheckout with (projectId, listingId, amountMinor, auth); amountMinor must equal listing priceMinor integer paise and the listing must still be Approved/version-matched; missing/expired/reused/mismatched authorization or paused project is refused and no provider call is made; createCheckout returns checkoutUrl + providerRef and creates a PendingCheckout Sale/checkout record, never a Paid sale
    violation: no checkout exists without owner approval and no sale is recorded from createCheckout alone
    source: FR7.3

  - id: BR6.3
    statement: A sale is recorded only from a signed payment webhook matching a known checkout, and replay cannot create a second sale.
    category: validation
    applies_to: Sale, WebhookEvent, Buyer
    trigger: POST /api/webhooks/payment arrives
    logic: IF payment webhook arrives THEN verify raw-body signature with payment provider secret before parsing/writing (invalid/missing returns 401/403 and is audited with no domain row); parse event id and required payload (missing event id rejected 400 audited); resolve project/listing/checkout by providerRef written at checkout creation before any write; dedupe on (projectId, pay, event.id) so replay returns 200 with no second sale; only a confirmed payment event for the matching amount/currency marks the PendingCheckout Sale Paid (or records one Sale Paid if checkout record is separate), binds/creates minimized Buyer ref (no card data) and sets paidAt; providerPaymentId unique; amount/currency mismatch is refused and audited; sale writes one C7 fact kind sale with amountMinor/revenueMinor
    violation: an unsigned or replayed webhook never creates or duplicates a sale, and a sale is never recorded without provider confirmation
    source: FR7.3, FR11.3

  - id: BR6.4
    statement: A paid buyer's delivery is private, expires after 7 days and allows at most 5 downloads, and a payment without delivery is visible.
    category: constraint
    applies_to: Sale, Delivery, MediaStore
    trigger: paying sale needs delivery, buyer downloads, or sale/delivery status is read
    logic: IF a Sale is Paid for an own_product file THEN create Delivery Issued with expiresAt = issuedAt + 7 days, maxDownloads = 5, downloadCount 0 and obtain the URL only through U2 MediaStore deliveryLink for same-project product_file; a Sale with no Delivery is surfaced as DeliveryPending; each download increments downloadCount via MediaStore/route and sets Downloaded; refuse when now >= expiresAt (Expired) or downloadCount = 5 (Exhausted) or delivery Revoked; product_file with a delivered sale cannot be deleted in C6; affiliate/content-deal sales have no file delivery and are marked Delivered/Completed by their own flow
    violation: no link is public/unlimited and a paid-but-undelivered state is never hidden
    source: FR7.4

  - id: BR6.5
    statement: Refunds are provider-reported and reverse the named sale; U6 never issues a refund without an owner refund authorization.
    category: authorization
    applies_to: Refund, Sale, U4 Authorization
    trigger: owner requests/authorizes refund or provider reports refund
    logic: IF a refund is executed THEN require a consumed single-use U4 Authorization action refund bound to (projectId, saleId, amountMinor) with contentHash sha256('refund:<saleId>:<amountMinor>'); call C11 PaymentClient.refund(projectId, saleId, amountMinor, auth) with 30 s timeout; refuse reused/expired/mismatched/auth missing; IF provider reports a refund by signed webhook/result for providerRefundId THEN record/reconcile one Refund (dedupe providerRefundId) state Succeeded, increment Sale.refundedMinor and set PartiallyRefunded or Refunded; a refund never exceeds remaining refundable amount and never targets another sale; automation/AI never initiates a refund
    violation: no refund is issued without owner authorization and no sale is reversed by a mismatched refund
    source: FR7.5

  - id: BR6.6
    statement: Affiliate link creation works manually or API-assisted and every /go/<token> redirect is tracked with source own_go_redirect.
    category: policy
    applies_to: AffiliateLink, ClickOut
    trigger: creating an affiliate link or receiving GET /go/<token>
    logic: IF an affiliate link is created THEN require project-scoped Offer kind affiliate and a non-blank absolute http/https targetUrl; mint an unguessable unique token even if the program provides no API (owner supplies URL); IF /go/<token> is requested THEN resolve active link, record one ClickOut (projectId, linkId, token, occurredAt, source own_go_redirect, no raw IP/user-agent, no PII), emit one C7 fact kind click via MetricsPort for U7, and redirect to targetUrl; unknown/inactive token returns 404 without a click record
    violation: no untracked link and no click attribution merged into Instagram native insights
    source: FR7.1

  - id: BR6.7
    statement: Affiliate commission imports keep confirmed commissions separate from estimates and dedupe rows.
    category: validation
    applies_to: CommissionImport
    trigger: importing a program report or owner CSV
    logic: IF a commission report is imported THEN require source program_report|owner_csv, status estimate|confirmed, non-negative integer amountMinor, currency and a rowRef; reject/flag rows with unknown status or malformed amounts; dedupe on (projectId, rowRef) so re-import writes nothing new; estimate rows are never counted as confirmed income and emit no confirmed commission fact; confirmed rows may emit C7 sale/revenue facts with confirmedCommission true; totals/import counts audited and report returned
    violation: estimate money is never counted as confirmed income and duplicate rows are not double-counted
    source: FR7.6

  - id: BR6.8
    statement: A content-creation deal records deliverables, their approval and owner-confirmed payment; v1 creates no automated invoice.
    category: policy
    applies_to: ContentDeal
    trigger: creating or updating a ContentDeal or recording its payment
    logic: IF a content deal is created THEN require non-blank clientRef/title, non-empty deliverables, amountMinor integer paise >= 0 and currency; deliverables move the deal through Active -> DeliverablesSubmitted -> Approved only when each deliverable has approval; Paid requires ownerConfirmedPayment=true and ownerConfirmedAt (owner confirmation, audited); no invoice generation or automated sending exists in v1; Completed after payment; audit each transition
    violation: a deal cannot be Approved before deliverables approval or Paid without owner confirmation, and no automated invoice is created
    source: FR7.7

  - id: BR6.9
    statement: Customer data is minimized, project-scoped, retained per policy and never placed in logs.
    category: constraint
    applies_to: Buyer, Delivery, DataRequest, RetentionPolicy, all U6 records
    trigger: collecting buyer/sale/delivery data, logging, or reading/writing any U6 record
    logic: IF customer data is collected THEN store only minimized project-scoped buyerRef and optional masked email/name (never card data, raw provider payload or unnecessary PII); every query filters by scope(projectId) and another project's record is NotFound; logs, errors and audit details never include customer records, email/name/ref raw values, secrets, card data or raw webhooks; retention follows active RetentionPolicy per dataType and backups follow the same policy
    violation: no cross-project customer read, no customer PII in logs/bundles, no unnecessary customer data collected
    source: FR11.5

  - id: BR6.10
    statement: Customer export returns only the same project/subject's data in a named format; deletion removes/anonymizes PII while retaining minimized financial records and auditing the action.
    category: policy
    applies_to: DataRequest, Buyer, Sale, Refund, Delivery
    trigger: owner creates and processes an export or deletion DataRequest
    logic: IF export requested THEN require format json|csv, gather only the same project + subjectRef's buyer/sale/refund/delivery/contact data, write named-format result reference, set ExportReady/Completed and audit; IF deletion requested THEN anonymize/delete customer contact fields on Buyer/related non-financial customer data (set anonymizedAt; buyerRef/email/name to placeholder), remove/expire private delivery access links as appropriate, but retain Sale/Refund/Profit records in minimized form (saleId, amounts, timestamps, non-identifying buyerId) for the financial record, set Completed and append one audit entry naming requestId/kind; fail with Failed+errorCode on error without partial silent data loss; no automated deletion of financial records
    violation: export never leaks another project/subject and deletion removes PII while keeping audited minimized financial records
    source: FR11.5

  - id: BR6.11
    statement: Every U6 record is project-scoped, uses U2 MediaStore for product files, U4 Authorization for money/platform actions, C11 for provider calls and C7 for facts.
    category: authorization
    applies_to: Offer, Listing, AffiliateLink, ClickOut, Sale, Buyer, Delivery, Refund, ContentDeal, DataRequest, RetentionPolicy, CommissionImport
    trigger: any U6 read, write or external call
    logic: IF a record belongs to another project THEN NotFound; IF product file media is read/stored THEN use U2 MediaStore project-scoped MediaObject/deliveryLink and never accept cross-project media; IF checkout/refund is called THEN call PaymentClient C11 only with a consumed U4 Authorization; IF money/click/sale facts are emitted THEN use C7 MetricsPort.recordFact with deterministic factId (no PII); U6 never approves listings, never sends Instagram messages, never calls the payment provider for checkout or refund without a consumed owner authorization, and never reads another unit's private tables except typed ports; secrets stay in U1 Vault and never appear in logs/responses/bundles
    violation: no cross-project access, no provider call without authorization, no secret or PII leak, no bypass of typed boundaries
    source: FR11.2, FR11.5
```

## Summary

| Rule | In one line | Source |
|---|---|---|
| BR6.1 | Public listing approved for exact version/hash; shows price, what buyer gets, real checkout link | FR7.2 |
| BR6.2 | Checkout requires consumed single-use sell authorization; createCheckout makes no sale | FR7.3 |
| BR6.3 | Sale only from signed confirmed payment webhook; replay creates no second sale | FR7.3/FR11.3 |
| BR6.4 | Private delivery: 7 days / 5 downloads; paid-undelivered visible | FR7.4 |
| BR6.5 | Refund only through owner refund authorization + provider report; reverses named sale | FR7.5 |
| BR6.6 | Affiliate /go link tracked manually or API-assisted; separate own_go_redirect click source | FR7.1 |
| BR6.7 | Commission import confirms vs estimates separate and deduped | FR7.6 |
| BR6.8 | Content deal deliverables/approval/owner-confirmed payment; no automated invoice | FR7.7 |
| BR6.9 | Customer data minimized, project-scoped, retained per policy, never logged | FR11.5 |
| BR6.10 | Export named format same subject; deletion anonymizes PII, keeps audited financial records | FR11.5 |
| BR6.11 | Project-scoped; MediaStore/C11/C7/U4 ports; no cross-project or secret/PII leak | FR11.2/FR11.5 |
