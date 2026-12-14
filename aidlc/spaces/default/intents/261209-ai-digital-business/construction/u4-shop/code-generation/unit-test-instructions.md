# Unit Test Instructions — u4-shop

Test-after, per the Testing Contract. **No test takes real money**: the provider is always a stub, and a build without `RAZORPAY_LIVE=1` refuses to create a live order.

## How to run this unit's tests

From the workspace root, exactly as written:

```
npx vitest run tests/shop
npx vitest run tests/api/checkout.test.ts tests/api/webhook-route.test.ts tests/api/deliver.test.ts
npx playwright test tests/e2e/buy.spec.ts tests/e2e/sales.spec.ts
```

## What must be tested

### Manufacture

| Case | Expectation |
|---|---|
| an approved listing | one product, one file, ready, buy link recorded through C6d |
| a guardrail refusal | product refused, listing held, nothing offered |
| a missing or empty file | held with "the file isn't ready to sell" |
| the owner typed a price | that price, `priceSource: owner` |
| no price typed | the ladder rung for the format |

### The webhook

| Case | Expectation |
|---|---|
| a valid signature | sale written, delivery created, both facts written |
| a forged signature | 401, nothing written |
| a replayed payload | acknowledged, nothing written, one sale |
| an oversized body | refused before parsing |
| an unknown product | orphan recorded with a sentence, no sale |
| a refund for an unknown payment | orphan recorded, never dropped |

### The four sale states

| Case | Expectation |
|---|---|
| payment confirmed | `paid` then `delivered` within the same call |
| delivery fails | `paid_not_delivered`, no delivery fact, visible on Sales |
| the owner presses deliver | `delivered`, the fact written, it joins the total |
| a refund | `refunded`, out of revenue, one refund fact |

### The download link

| Case | Expectation |
|---|---|
| a valid token | the file streams, the count increments |
| a wrong token | "not one I recognise" |
| an expired token | "this link has expired" |
| six downloads | "used five times" |
| the response | contains no storage host and no bucket URL |

### The redirect

| Case | Expectation |
|---|---|
| a buy token | a click-out recorded, then the buy page |
| an affiliate token | a click-out recorded, then a redirect to the stored https target |
| `?url=https://evil.example` | ignored entirely |
| a click-out | never writes a money fact, never creates a sale |

### The buyer pages

| Case | Expectation |
|---|---|
| the buy page | product, price as text, one pay action |
| accessibility | axe clean at WCAG 2.1 AA on both pages |
| the download page | no buyer data echoed back |

## Expected coverage targets

80% of lines, measured by Build and Test on the full suite. The webhook, the delivery checks and the money facts are tested to every branch.

## Not tested, and why

The provider's own behaviour — it is their system, and the stub models the parts we depend on. Real card flows — never in CI.
