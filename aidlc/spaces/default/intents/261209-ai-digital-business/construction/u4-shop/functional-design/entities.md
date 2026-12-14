# Entities — u4-shop

## Sources

- `inception/units-generation/unit-of-work.md` — u4-shop's definition and done-when.
- `inception/requirements-analysis/requirements.md` — FR8 (listing), FR9 (sale, delivery, refund), FR10 (the money summary).
- `inception/domain-design/components.md` — ProductForge and Commerce, and their entities.
- `inception/contract-design/contract-summary.md` — C6d (record the product), C16 (visits), C17 (manufacture trigger), C19/C20 (money facts).
- `../u3-mind/functional-design/rules.md` — BR2.4, the listing that must carry its buy link inside the approved caption.

```yaml
entities:
  - name: Product
    description: >
      One sellable file, made from an approved listing, with the guardrail result
      that allowed it to be offered.
    owner: ProductForge
    attributes:
      - name: productId
        type: identifier
        required: true
        unique: true
      - name: listingQueueItemId
        type: reference
        required: true
        references: QueueItem (u1)
        unique: true
        description: one product per approved listing
      - name: format
        type: enum
        required: true
        values: [pdf_guide, ebook, prompt_pack, course]
        description: the same four values C6 and u3's price ladder use
      - name: title
        type: text
        required: true
      - name: fileRef
        type: text
        required: false
        description: the stored object's key; absent until manufactured
      - name: fileBytes
        type: integer
        required: false
      - name: pricePaise
        type: integer
        required: true
        description: the owner's price if they typed one, else the ladder rung for the format
      - name: priceSource
        type: enum
        required: true
        values: [ladder, owner]
      - name: state
        type: enum
        required: true
        values: [manufacturing, ready, refused, withdrawn]
        default: manufacturing
      - name: refusalReason
        type: text
        required: false
        description: one plain sentence when the guardrail refused the finished product
      - name: manufacturedAt
        type: timestamp
        required: false
    constraints:
      - state ready requires fileRef and a passed guardrail
      - a refused product can never be offered; the listing is held with the reason
      - pricePaise must be one of the ladder rungs unless priceSource is owner
      - the product's file is never overwritten; a new version is a new product

  - name: Sale
    description: >
      One payment the provider confirmed. The provider is the only source of truth
      about money; this row is what it said.
    owner: Commerce
    attributes:
      - name: saleId
        type: identifier
        required: true
        unique: true
      - name: provider
        type: enum
        required: true
        values: [razorpay]
      - name: providerPaymentId
        type: text
        required: true
        unique: true
        description: the provider's own id; the idempotence key for the webhook
      - name: productId
        type: reference
        required: true
        references: Product
      - name: amountPaise
        type: integer
        required: true
      - name: currency
        type: text
        required: true
        default: INR
      - name: buyerRef
        type: text
        required: true
        description: the provider's buyer reference or masked contact — never full card data, never a password
      - name: postRef
        type: text
        required: false
        description: the post that carried the link, when the click-out recorded one
      - name: state
        type: enum
        required: true
        values: [paid, delivered, paid_not_delivered, refunded]
        default: paid
      - name: paidAt
        type: timestamp
        required: true
      - name: deliveredAt
        type: timestamp
        required: false
    constraints:
      - one row per providerPaymentId; a replayed webhook changes nothing
      - only a delivered sale counts as revenue; paid_not_delivered is a defect state, not a sale
      - a refunded sale keeps its row and stops counting as revenue

  - name: Delivery
    description: The private link that hands the file over, and what it was used for.
    owner: Commerce
    attributes:
      - name: deliveryId
        type: identifier
        required: true
        unique: true
      - name: saleId
        type: reference
        required: true
        references: Sale
      - name: tokenHash
        type: text
        required: true
        unique: true
        description: a hash of the link token; the token itself is never stored
      - name: downloads
        type: integer
        required: true
        default: 0
      - name: maxDownloads
        type: integer
        required: true
        default: 5
      - name: expiresAt
        type: timestamp
        required: true
        description: 72 hours after delivery
      - name: createdAt
        type: timestamp
        required: true
    constraints:
      - a token is single-purpose and cannot be guessed: 128 bits, hashed at rest
      - after expiry or maxDownloads the link says so plainly and offers a re-send to the buyer's reference
      - a delivery is created only for a confirmed payment

  - name: LinkToken
    description: >
      The public, stable address a post carries. The token is generated at draft
      time, before the queue item exists, so the approved caption can contain the
      real link; the item id is recorded afterwards.
    owner: Commerce
    attributes:
      - name: token
        type: identifier
        required: true
        unique: true
        description: 128 bits from a CSPRNG, generated by u3 when it drafts the item
      - name: kind
        type: enum
        required: true
        values: [buy, affiliate]
      - name: queueItemId
        type: reference
        required: false
        references: QueueItem (u1)
        description: filled when the draft is enqueued; absent for the seconds between draft and enqueue
      - name: targetUrl
        type: text
        required: false
        description: the affiliate destination, https only; absent for a buy link
      - name: platform
        type: text
        required: false
        description: for an affiliate link, the platform that pays
      - name: createdAt
        type: timestamp
        required: true
    constraints:
      - one token per queue item, and one row per token
      - the token is random, never derived from an id, because the id does not exist when the caption is written
      - an affiliate targetUrl is stored at draft time and is the only redirect destination; a request can never supply one
      - a buy token resolves to the product made from its queue item, once it exists

  - name: ClickOut
    description: A click on a buy or affiliate link, attributed to the post that carried it. Never a sale.
    owner: Commerce
    attributes:
      - name: clickOutId
        type: identifier
        required: true
        unique: true
      - name: linkToken
        type: text
        required: true
        description: the token in the redirect URL
      - name: postRef
        type: text
        required: false
      - name: platform
        type: text
        required: false
        description: for an affiliate link, the platform that pays
      - name: targetUrl
        type: text
        required: true
      - name: clickedAt
        type: timestamp
        required: true
    constraints:
      - a click-out is never revenue and never a sale
      - the redirect target must be https and must be one this unit stored at listing time, never one taken from the request

  - name: Refund
    description: A refund the provider reported. The AI never issues one.
    owner: Commerce
    attributes:
      - name: refundId
        type: identifier
        required: true
        unique: true
      - name: saleId
        type: reference
        required: true
        references: Sale
      - name: providerRefundId
        type: text
        required: true
        unique: true
      - name: amountPaise
        type: integer
        required: true
      - name: reason
        type: text
        required: false
      - name: refundedAt
        type: timestamp
        required: true
    constraints:
      - one row per providerRefundId
      - a refund names the sale it reverses; the sale becomes refunded and stops counting
```

## Summary

| Entity | Why it exists |
|---|---|
| **Product** | One file, made from one approved listing, with the price the owner chose and the guardrail result that let it be sold. |
| **Sale** | What the provider said happened. `paid_not_delivered` is its own state precisely so a paid customer with no file can never be counted as revenue. |
| **Delivery** | A private, expiring, download-limited link — and the record of how it was used. |
| **ClickOut** | Attention, measured, attributed to a post, and never confused with money. |
| **LinkToken** | The stable `/go/<id>` address a post carries — known at draft time, so the approved caption contains the real link. |
| **Refund** | A reversal the provider reported. The AI has no code path that creates one. |

Site visits (`VisitFact`) are written here through C16, and money facts through C19/C20 into u1's MetricsVault — so the funnel has exactly one writer per stage and u5 reads one place.
