# Rules — u4-shop

```yaml
rules:
  - id: BR1.1
    statement: An approved listing is manufactured once, and a refused product can never be offered.
    category: policy
    appliesTo: every listing the owner approves
    trigger: u1's clock fires `manufacture` for an approved listing
    logic: >
      Build the file from the listing's brief. Run u1's guardrail check on the
      finished product's text (the cover, the blurb, any claim in the file).
      IF it refuses THEN the product is state refused, the listing is held with the
      refusal sentence, and nothing is offered for sale.
      ELSE the file is stored, the product is ready, and u1 records it through C6d so
      the publish path can find its buy link.
    violation: nothing is offered; the refusal is visible on the card
    source: AC8.1.1, FR12.1, C17, C6d

  - id: BR1.2
    statement: The price is the owner's, or the ladder's when they did not type one.
    category: validation
    appliesTo: every product
    trigger: a listing is approved
    logic: >
      IF the owner typed a price on the approval card THEN pricePaise is that value,
      priceSource is owner, and it must be a whole rupee amount between ₹1 and ₹100,000.
      ELSE pricePaise is the ladder rung for the format (₹99 pdf_guide, ₹199 ebook,
      ₹299 prompt_pack, ₹499 course) and priceSource is ladder.
      The model never supplies a price; a price it proposes is discarded.
    violation: a listing cannot be approved with an invalid price; nothing is offered
    source: Q4 answer B, u3 BR2.4

  - id: BR2.1
    statement: Nothing is delivered until the provider confirms the payment.
    category: constraint
    appliesTo: every order
    trigger: a buyer completes the checkout page
    logic: >
      The buyer page asks the provider to collect the money; it never marks anything
      paid itself. Only a webhook whose signature verifies may record a payment.
      IF the webhook signature fails THEN the request is refused and recorded, and
      nothing changes.
    violation: an unconfirmed payment never delivers; a bad signature is refused
    source: AC9.1.2, S41

  - id: BR2.2
    statement: A confirmed payment is delivered, or it is PAID, NOT DELIVERED — never silently counted as a sale.
    category: policy
    appliesTo: every confirmed payment
    trigger: a verified payment webhook
    logic: >
      Write the sale with state paid, then create the delivery and its link.
      IF the delivery is created and the buyer is shown the page THEN state delivered,
      deliveredAt set, and the sale counts.
      IF delivery fails (storage error, missing file) THEN state paid_not_delivered,
      the Sales screen shows it with a one-tap "deliver it now", and it is NOT counted
      as revenue until it is delivered.
    violation: a paid order that never appears on the Sales screen is a defect
    source: AC9.1.1, AC9.3.1

  - id: BR2.3
    statement: The download link is private, expiring and limited.
    category: constraint
    appliesTo: every delivery
    trigger: a delivery is created
    logic: >
      Generate 128 bits of randomness, store only its hash, and serve the file only
      when the presented token hashes to a stored one, the sale is delivered, the
      link is unexpired (72 hours) and downloads are below 5.
      IF any check fails THEN one plain sentence says which (expired, used up,
      or not found) and offers the re-send path.
    violation: the file is never served without a valid token; a used-up link cannot be replayed
    source: Q2 answer A, S42

  - id: BR2.4
    statement: A refund is the provider's, and it moves the sale out of sales.
    category: policy
    appliesTo: every refund
    trigger: a verified refund webhook
    logic: >
      Record the refund against its sale, set the sale to refunded, and exclude it
      from revenue and from the sales count from that moment on. The AI never issues
      a refund and has no code path that calls the provider's refund API.
    violation: a refunded sale still counted is a defect
    source: AC9.4.1, FR9.4

  - id: BR3.1
    statement: A click-out is recorded, attributed, and never counted as money.
    category: calculation
    appliesTo: every buy or affiliate link
    trigger: a visitor opens a link token
    logic: >
      Look the token up, record one click-out with the post it belongs to, then
      redirect to the https target stored at listing time. A click-out never creates
      a sale, never writes a money fact, and never counts toward revenue.
    violation: a click counted as a sale is a defect
    source: AC9.2.2

  - id: BR3.2
    statement: Every provider message is idempotent by the provider's own id.
    category: constraint
    appliesTo: payments and refunds
    trigger: any webhook
    logic: >
      IF a sale already exists for this providerPaymentId, or a refund for this
      providerRefundId, THEN the webhook is acknowledged and changes nothing.
      The provider may deliver a webhook many times; the record is written once.
    violation: a duplicate sale or a double delivery is a defect
    source: C19, AC9.1.1

  - id: BR3.3
    statement: The buyer's data is the minimum needed to hand over the file, and no more.
    category: authorization
    appliesTo: the sale row, the delivery page, every log line
    trigger: any payment or delivery
    logic: >
      Store the provider's buyer reference (or a masked contact) and nothing else:
      no card data, no full address, no password. The delivery page shows the order
      reference, the product title and the download button — nothing about the buyer.
    violation: storing card data is a defect; the redacting logger strips anything that looks like one
    source: S43

  - id: BR4.1
    statement: A sale counts only when it is delivered, and the number is the same everywhere.
    category: calculation
    appliesTo: the Sales screen, the money summary, the weekly read
    trigger: any sale, delivery or refund
    logic: >
      Write one money fact per event through C7's `publishSaleFact` into u1's
      MetricsVault — `kind: sale` when the provider confirms, `kind: delivery` when
      the file is handed over, `kind: refund` when the provider reverses. **The
      delivery fact is not optional**: u1's fold counts revenue only for a sale that
      also has a delivery fact, so a missing one makes every sale read zero.
      Every reader folds those facts (u1's M1–M5). Revenue is the sum of delivered,
      non-refunded amounts. The Sales screen and the dashboard read the same fold,
      so they cannot disagree.
    violation: a screen that computes its own total is a defect; a delivered sale with no delivery fact is a defect
    source: AC9.2.1, FR10.1, C7

  - id: BR4.4
    statement: The link a post carries is generated before the caption is written, so the approved text contains the real address.
    category: constraint
    appliesTo: buy and affiliate links
    trigger: a listing or affiliate item is drafted
    logic: >
      When u3 drafts an item, this unit generates a token (128 bits, CSPRNG) and
      records a `LinkToken` for it: `kind: buy` for a listing, or `kind: affiliate`
      with the https destination and the paying platform. The draft's caption then
      carries `/go/<token>`, which exists before the queue item does — the item id
      is assigned by `enqueue`, so it can never be the thing the caption points at.
      When the item is enqueued, the row's `queueItemId` is filled in.
      IF a draft carries a link with no `LinkToken` THEN it is dropped, because u2
      will refuse a caption whose link was not in the approved text.
      `/go/<token>` records one click-out, then either shows the buy page or
      redirects to the stored affiliate target — never to a URL taken from the request.
    violation: a caption whose link does not resolve, or is created after approval, is a defect
    source: AC9.2.2, C6d, u2 BR5.3

  - id: BR4.2
    statement: Every sale names the post that produced it, when one did.
    category: policy
    appliesTo: every sale
    trigger: a payment webhook
    logic: >
      IF the buyer arrived through a click-out token THEN the sale carries that
      click-out's postRef, so the weekly read can attribute money to a post. IF not,
      postRef is absent and the sale is still a sale — attribution is a fact to record,
      never a gate.
    violation: a sale refused for lack of attribution is a defect
    source: AC9.2.2, AC14.1.2

  - id: BR4.3
    statement: A product that cannot be delivered is not offered.
    category: validation
    appliesTo: listings, products
    trigger: before the buy link is recorded
    logic: >
      IF the product's file is missing, empty, or larger than the storage rule allows
      THEN the product is not ready and the listing is held with "the file isn't ready
      to sell"; no buy link is recorded.
    violation: held, nothing offered
    source: C6d, AC9.1.1
```

## Rules summary

| Rule | In one line |
|---|---|
| BR1.1 | One approved listing, one product; a refused product is never sold. |
| BR1.2 | Your price if you typed one, the ladder if you did not. |
| BR2.1 | Nothing is delivered before the provider confirms, and a bad signature changes nothing. |
| BR2.2 | Delivered, or PAID, NOT DELIVERED — never silently counted. |
| BR2.3 | The link is private, expires in 72 hours, and allows five downloads. |
| BR2.4 | A refund is the provider's, and it takes the sale out of sales. |
| BR3.1 | A click is attention, never money. |
| BR3.2 | A repeated webhook changes nothing. |
| BR3.3 | The buyer's data is the minimum needed to hand over the file. |
| BR4.1 | A sale counts when delivered, and every screen reads the same number. |
| BR4.2 | Every sale names the post that produced it, when one did. |
| BR4.3 | A file that cannot be delivered is never offered. |
| BR4.4 | The link a post carries is stable, and exists before you approve the caption. |
