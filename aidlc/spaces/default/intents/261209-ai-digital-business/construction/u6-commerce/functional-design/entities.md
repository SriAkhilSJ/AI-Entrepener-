# Entities — U6 Commerce

The records U6 owns: offers/listings and affiliate links, tracked `/go` clicks, sales/buyers/deliveries/refunds, content deals, and customer-data retention/export/deletion. U6 reads U4 `ReviewItem`/`Approval`/`Authorization` through the approval gate, stores product files through U2 MediaStore (C6), calls the payment provider only through C11 `PaymentClient`, and writes sales/clicks/money facts to U7 only through C7 `MetricsPort.recordFact`. Every record carries `projectId`.

Sources: `inception/units-generation/unit-of-work.md` (U6 Commerce), `requirements-analysis/requirements.md` (FR7.1–7.8, FR11.4–11.5), `domain-design/components.md` (Shop, PrivacyDesk), and contracts C6, C7, C9, C11, C12, C14.

```yaml
entities:
  - name: Offer
    description: What a project sells and its business model (affiliate, own product, content deal).
    attributes:
      - {name: offerId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: kind, type: enum, required: true, values: [affiliate, own_product, content_deal]}
      - {name: title, type: string, required: true}
      - {name: description, type: string, required: true}
      - {name: priceMinor, type: integer, required: false, min: 0, description: "integer paise; required for own_product"}
      - {name: currency, type: string, required: true, default: INR}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "priceMinor is integer paise >= 0 and required for own_product; affiliate/content_deal offers may omit it"
      - "every Offer is project-scoped; another project's offer is NotFound"

  - name: Listing
    description: The owner-approved public offer: what is sold, price, what the buyer receives and the checkout link; approval binds one version and contentHash through U4.
    attributes:
      - {name: listingId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: offerId, type: identifier, required: true}
      - {name: title, type: string, required: true}
      - {name: priceMinor, type: integer, required: true, min: 0}
      - {name: currency, type: string, required: true}
      - {name: whatBuyerReceives, type: string, required: true}
      - {name: checkoutPath, type: string, required: true, description: "/buy/<token> or approved checkout URL"}
      - {name: fileMediaId, type: identifier, required: false, description: "U2 MediaStore product_file id for own_product"}
      - {name: version, type: integer, required: true, min: 1}
      - {name: contentHash, type: string, required: true}
      - {name: state, type: enum, required: true, values: [Draft, InReview, Approved, Archived]}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "a public listing requires state Approved and a matching current version/contentHash bound to a U4 ReviewItem of kind listing + Active Approval"
      - "preview always shows title, priceMinor (formatted), whatBuyerReceives and the real checkout link; any edit increments version, recomputes contentHash and returns state InReview"
      - "fileMediaId must be a same-project U2 MediaStore product_file; it is never accepted from another project"

  - name: AffiliateLink
    description: A tracked affiliate redirect token for an offer, created manually/API-assisted even when the program has no API.
    attributes:
      - {name: linkId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: offerId, type: identifier, required: true}
      - {name: token, type: string, required: true, unique: true}
      - {name: targetUrl, type: string, required: true}
      - {name: program, type: string, required: false}
      - {name: active, type: boolean, required: true, default: true}
      - {name: createdAt, type: timestamp, required: true}
    constraints:
      - "token is unguessable and globally unique; /go/<token> resolves only an active link for the matching project"
      - "targetUrl is an absolute http/https URL; no secret credential is stored in the token or URL query"

  - name: ClickOut
    description: One tracked /go/<token> redirect click; the own_go_redirect source kept separate from Instagram native/Story insights.
    attributes:
      - {name: clickId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: linkId, type: identifier, required: true}
      - {name: token, type: string, required: true}
      - {name: occurredAt, type: timestamp, required: true}
      - {name: source, type: enum, required: true, values: [own_go_redirect]}
      - {name: referrerClass, type: string, required: false}
      - {name: utm, type: map, required: false}
    constraints:
      - "click records contain no customer PII; raw IP/user-agent is not stored"
      - "each accepted redirect records one ClickOut and one C7 fact kind click with source own_go_redirect; U5 never writes this row"

  - name: Buyer
    description: Minimized buyer reference for a project; enough to answer privacy requests without storing unnecessary personal data.
    attributes:
      - {name: buyerId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: buyerRef, type: string, required: true, description: "masked/hashed provider customer reference or email hash"}
      - {name: emailMasked, type: string, required: false}
      - {name: nameMasked, type: string, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: anonymizedAt, type: timestamp, required: false}
    constraints:
      - "buyerRef is project-scoped and minimizes PII; raw payment credentials/card data are never stored"
      - "deletion request sets buyerRef/email/name to anonymized placeholder, sets anonymizedAt, and leaves Sale/Refund financial records intact in minimized form"

  - name: Checkout
    description: The checkout intent created by C11 createCheckout and resolved by the signed payment webhook; createCheckout alone never creates a Sale.
    attributes:
      - {name: checkoutId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: listingId, type: identifier, required: true}
      - {name: listingVersion, type: integer, required: true}
      - {name: listingContentHash, type: string, required: true}
      - {name: provider, type: string, required: true}
      - {name: providerRef, type: string, required: true, unique: true, scope: provider}
      - {name: amountMinor, type: integer, required: true, min: 0}
      - {name: currency, type: string, required: true}
      - {name: state, type: enum, required: true, values: [Pending, Confirmed, Expired]}
      - {name: expiresAt, type: timestamp, required: true, description: "createdAt + 30 minutes or earlier provider checkpoint expiry"}
      - {name: expiredAt, type: timestamp, required: false}
      - {name: saleId, type: identifier, required: false, unique: true}
      - {name: createdAt, type: timestamp, required: true}
      - {name: completedAt, type: timestamp, required: false}
    constraints:
      - "created only after a consumed single-use U4 sell authorization for an Approved listing version/contentHash; amountMinor equals listing priceMinor integer paise"
      - "(provider, providerRef) is unique; a payment webhook resolves the Checkout by providerRef before any domain write"
      - "Pending -> Expired when now >= expiresAt (createdAt + 30 minutes, or earlier provider expiry) with no confirmed payment; expiredAt set"
      - "a signed confirmed payment webhook arriving for an Expired Checkout with matching providerRef/amount is still honored once: Checkout -> Confirmed, expiredAt cleared, saleId set and one Sale created so captured money is never lost; replay dedupe prevents a second Sale"
      - "Pending or Expired -> Confirmed happens only when the matching signed payment webhook creates the one Sale and sets saleId; at most one Sale exists per Checkout (Checkout.saleId unique and Sale.checkoutId unique); createCheckout alone never creates a Sale"

  - name: Sale
    description: One provider-confirmed purchase of a listing; created only by the signed payment webhook that confirms a known Checkout.
    attributes:
      - {name: saleId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: checkoutId, type: identifier, required: true, unique: true, description: "the one Checkout this Sale confirms; enforces at most one Sale per Checkout"}
      - {name: listingId, type: identifier, required: true}
      - {name: listingVersion, type: integer, required: true}
      - {name: listingContentHash, type: string, required: true}
      - {name: buyerId, type: identifier, required: true}
      - {name: provider, type: string, required: true}
      - {name: providerPaymentId, type: string, required: true, unique: true, scope: provider}
      - {name: providerRef, type: string, required: true, description: "checkout/order reference from createCheckout"}
      - {name: amountMinor, type: integer, required: true, min: 0}
      - {name: currency, type: string, required: true}
      - {name: state, type: enum, required: true, values: [Paid, DeliveryPending, Delivered, PartiallyRefunded, Refunded]}
      - {name: paidAt, type: timestamp, required: false}
      - {name: refundedMinor, type: integer, required: true, default: 0, min: 0}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "a Sale is created only by the signed payment webhook that confirms a known Checkout (providerRef); createCheckout creates only a Checkout Pending row and never creates a Sale"
      - "at most one Sale exists per Checkout via Sale.checkoutId unique (and Checkout.saleId unique); providerPaymentId and (provider, providerRef) uniqueness plus the payment WebhookEvent dedupe ensure a replayed webhook creates no second Sale"
      - "amountMinor is integer paise equal to the approved listing price at checkout; a mismatch is refused and audited"
      - "refundedMinor <= amountMinor; Refunded requires refundedMinor = amountMinor; PartiallyRefunded requires 0 < refundedMinor < amountMinor"
      - "a Paid sale without a Delivery remains visibly DeliveryPending until delivery is issued/recorded"

  - name: Delivery
    description: Private expiring download-limited access to a paid buyer's product file through U2 MediaStore deliveryLink.
    attributes:
      - {name: deliveryId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: saleId, type: identifier, required: true}
      - {name: mediaId, type: identifier, required: true}
      - {name: expiresAt, type: timestamp, required: true}
      - {name: maxDownloads, type: integer, required: true, default: 5}
      - {name: downloadCount, type: integer, required: true, default: 0, min: 0}
      - {name: state, type: enum, required: true, values: [Issued, Downloaded, Exhausted, Expired, Revoked]}
      - {name: issuedAt, type: timestamp, required: true}
      - {name: lastDownloadAt, type: timestamp, required: false}
    constraints:
      - "expiresAt = issuedAt + 7 days; maxDownloads = 5; downloadCount <= maxDownloads"
      - "access is granted only through U2 MediaStore deliveryLink for the same project; link is private and expires after 7 days or 5 downloads, whichever comes first"
      - "state Exhausted when downloadCount = maxDownloads; Expired when now >= expiresAt; a download beyond limit/expiry is refused"
      - "product_file deletion with a delivered sale is refused (C6)"

  - name: Refund
    description: A provider-confirmed refund of a named sale; U6 never issues a refund without an owner refund authorization.
    attributes:
      - {name: refundId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: saleId, type: identifier, required: true}
      - {name: provider, type: string, required: true, description: "payment provider inherited from the Sale for providerRefundId dedupe"}
      - {name: amountMinor, type: integer, required: true, min: 0}
      - {name: reason, type: string, required: true}
      - {name: providerRefundId, type: string, required: false, unique: true, scope: provider}
      - {name: state, type: enum, required: true, values: [Requested, Processing, Succeeded, Failed]}
      - {name: requestedAt, type: timestamp, required: true}
      - {name: completedAt, type: timestamp, required: false}
      - {name: failureCode, type: string, required: false}
    constraints:
      - "refund execution requires a single-use U4 Authorization with action refund bound to saleId and amountMinor and recomputed hash sha256('refund:<saleId>:<amountMinor>') minted by the owner console authorizeRefund (C14) from the Approved refund ReviewItem; U6 never mints a refund authorization and calls only U4 approvalGate.consumeAuthorization(authorizationId) immediately before C11 PaymentClient.refund; no provider call without consumed auth"
      - "a refund reverses the named Sale (Succeeded increments refundedMinor and updates Sale state); it never targets a different sale or amount; U6 exposes the updated Sale/refundedMinor/net figures through its Shop query port for U8/U7 dashboards (no new C7 kind is invented)"
      - "timeout/network/5xx/unknown refund outcome keeps Refund in Processing (not Failed) and reconciles by providerRefundId/provider lookup before any retry; Failed is only a definitive provider rejection/non-retryable error, and no new refund attempt/authorization is allowed for an unresolved Processing refund"
      - "the AI/automation never issues a refund; only an owner-approved refund authorization starts the provider refund path; a signed provider refund webhook/result (POST /api/webhooks/payment, raw signature verified, payment WebhookEvent deduped) resolves the named Sale and creates a Refund Succeeded directly when no Requested row exists or updates the existing Requested/Processing row, deduping providerRefundId per provider"

  - name: CommissionImport
    description: Affiliate commission report import (program report or owner CSV) with confirmed commissions kept separate from estimates.
    attributes:
      - {name: importId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: offerId, type: identifier, required: true}
      - {name: source, type: enum, required: true, values: [program_report, owner_csv]}
      - {name: status, type: enum, required: true, values: [estimate, confirmed]}
      - {name: amountMinor, type: integer, required: true, min: 0}
      - {name: currency, type: string, required: true}
      - {name: periodStart, type: timestamp, required: false}
      - {name: periodEnd, type: timestamp, required: false}
      - {name: rowRef, type: string, required: true, description: "dedupe key from report row/external id"}
      - {name: importedAt, type: timestamp, required: true}
    constraints:
      - "status estimate rows are never counted as confirmed income; only confirmed rows emit confirmed commission facts"
      - "(projectId, rowRef) dedupe prevents importing the same row twice"

  - name: ContentDeal
    description: A content-creation client deal with deliverables, approval and owner-confirmed payment; no automated invoicing in v1.
    attributes:
      - {name: dealId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: offerId, type: identifier, required: true, description: "same-project Offer of kind content_deal"}
      - {name: clientRef, type: string, required: true}
      - {name: title, type: string, required: true}
      - {name: deliverables, type: array, required: true, shape: "[{name, dueAt?, approvedAt?, approvedBy?}]"}
      - {name: amountMinor, type: integer, required: true, min: 0}
      - {name: currency, type: string, required: true}
      - {name: state, type: enum, required: true, values: [Draft, Active, DeliverablesSubmitted, Approved, Paid, Completed, Cancelled]}
      - {name: ownerConfirmedPayment, type: boolean, required: true, default: false}
      - {name: ownerConfirmedAt, type: timestamp, required: false}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "offerId must reference a same-project Offer of kind content_deal; another project's offer is refused NotFound"
      - "deliverables are non-empty; each deliverable records approval before the deal can be Approved"
      - "Payment is owner-confirmed only (ownerConfirmedPayment=true + timestamp); no automated invoice is generated or sent in v1"

  - name: RetentionPolicy
    description: Per-data-type retention rule for customer and lead data, applied to live data and backups alike.
    attributes:
      - {name: policyId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: dataType, type: enum, required: true, values: [buyer_contact, dm_conversation, comment_author, click_meta, sale_record, refund_record, delivery_record]}
      - {name: retentionDays, type: integer, required: true, min: 1}
      - {name: action, type: enum, required: true, values: [delete, anonymize, retain_financial]}
      - {name: active, type: boolean, required: true, default: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "sale/refund/profit records are retained in minimized form for the financial record; customer contact/conversation/author data are deleted or anonymized"
      - "one active policy per (projectId, dataType)"
      - "backups follow the same retention policy as live data (U9 backup retention consumes this policy)"

  - name: DataRequest
    description: Owner-handled customer data export or deletion request with named format, audit and completion status.
    attributes:
      - {name: requestId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: kind, type: enum, required: true, values: [export, deletion]}
      - {name: subjectRef, type: string, required: true, description: "project-scoped buyer/participant reference"}
      - {name: format, type: enum, required: false, values: [json, csv]}
      - {name: state, type: enum, required: true, values: [Requested, ExportReady, Completed, Failed]}
      - {name: resultRef, type: string, required: false}
      - {name: requestedAt, type: timestamp, required: true}
      - {name: completedAt, type: timestamp, required: false}
      - {name: errorCode, type: string, required: false}
    constraints:
      - "export requires a named format (json or csv) and returns customer data for the same project/subjectRef only"
      - "deletion removes or anonymizes customer PII and leaves Sale/Refund financial records retained in minimized form; completion is audited"
      - "every request/export/deletion is audited; logs and bundles never contain secrets or customer records"
      - "project-scoped; another project's data is never included"

  - name: WebhookEvent
    description: Signed payment webhook dedupe record keyed by project + provider event id (C12).
    attributes:
      - {name: eventId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: providerEventId, type: string, required: true, unique: true, scope: project}
      - {name: eventType, type: string, required: true}
      - {name: receivedAt, type: timestamp, required: true}
      - {name: processedAt, type: timestamp, required: false}
    constraints:
      - "recorded only after raw-body signature verification; missing event id rejected 400 and audited before any domain write"
      - "(projectId, providerEventId) unique with ON CONFLICT DO NOTHING so a replayed webhook returns 200 with no second Sale/domain row; event key is (projectId, pay, event.id)"
```

## Summary

Fourteen records. Checkout records checkout intent while Sale exists only after signed payment confirmation; WebhookEvent stores payment event dedupe. Offers, listings, affiliate links, click-outs, buyers, sales, deliveries, refunds, commission imports, content deals, retention policies and data requests cover U6's money/customer path. Approval/authorization remain U4's (C9) and checkout/refund calls go only through C11 `PaymentClient`; facts go to U7 through C7 `MetricsPort`; media links come only from U2 MediaStore (C6); privacy never retains more customer PII than the financial record needs.
