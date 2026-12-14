# Performance Requirements — u4-shop

**Sources:** `../functional-design/functional-spec.md` §2–§7, `../functional-design/rules.md` BR1.1–BR4.4.

## Traceability IDs

| Inception NFR | This unit's requirement IDs |
|---|---|
| NFR1.1 (no secret leaks) | S41–S50 in `security-requirements.md` |
| NFR2.1 (a failed action leaves nothing broken) | RL1–RL5 |
| NFR3.1 (checkout and delivery latency) | PF1–PF6 |
| NFR3.2 (the Sales screen) | PF7–PF8 |
| NFR3.3 (provider limits) | TM1–TM3 |
| NFR4.1 (observability) | O1–O4 |
| NFR5.1 (accessibility) | Y1–Y3 |
| NFR6.1 (cost, provider fees) | CO1–CO4 |
| NFR7.1 (retention) | D1–D3 |

## Checkout and delivery

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| PF1 | The buy page renders | under 2 s on mobile data | Lighthouse + e2e |
| PF2 | Asking the provider for a payment order | 10 s timeout, then one sentence and a retry | stub with a hang |
| PF3 | A verified payment webhook is recorded and the delivery created | under 3 s | timed test with a stub provider |
| PF4 | A file download starts | under 1 s for the first byte, on a 2 MB file | benchmark |
| PF5 | Manufacture of one product | under 60 s, hard stop at 5 minutes | timed test with a large brief |
| PF6 | The delivery page never waits on the provider | renders from stored rows only | e2e with the provider stubbed down |

## The Sales screen

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| PF7 | The Sales screen renders | under 2 s for 500 sales | seeded benchmark |
| PF8 | The PAID, NOT DELIVERED list is first in the DOM | always, even when empty (then it is one line) | e2e |

## Provider limits

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| TM1 | One sale row per `providerPaymentId`, however many webhooks arrive | exactly 1 | replay test with the same payload five times |
| TM2 | One refund row per `providerRefundId` | exactly 1 | replay test |
| TM3 | No provider API call outside checkout, webhook verification and the owner's "deliver it now" | 0 idle calls | recorded-client test over an idle minute |

## Cost

| ID | Requirement | Check |
|---|---|---|
| CO1 | No monthly fee; the provider charges per successful payment only | the stack table |
| CO2 | The fee is shown to the owner, not hidden | the Sales screen shows the gross amount and the provider's fee as two numbers |
| CO3 | No storage growth beyond the free tier | products under 20 MB each, projected under 1 GB/year at 50 sales |
| CO4 | No third-party service added for email, SMS or analytics | none exists in the stack |

## Data retention

| ID | Requirement | Check |
|---|---|---|
| D1 | Every sale, refund, click-out and delivery is kept forever | query the oldest row after a year |
| D2 | A buyer's personal data is the minimum and is not duplicated into logs | log grep |
| D3 | A delivery token's hash is kept after expiry, so a replay is still refused | test after expiry |

## Accessibility

| ID | Requirement | Check |
|---|---|---|
| Y1 | Both buyer pages meet WCAG 2.1 AA | axe scan |
| Y2 | The price is text, and the pay action is a real button | visual audit |
| Y3 | The Sales screen's tables have headers and the attention list is first | keyboard pass |

## Observability

| ID | Requirement | Check |
|---|---|---|
| O1 | Every money event writes exactly one activity line | seeded run, count lines |
| O2 | Every failure the buyer sees is one sentence with a next step | review of each string |
| O3 | The owner can see, in one place, every order that needs attention | e2e with a forced failure |
| O4 | No card data, token or provider secret ever appears in a log | redaction test |

## Reliability

| ID | Requirement | Check |
|---|---|---|
| RL1 | A webhook that fails to process is retried by the provider, and the second attempt succeeds without duplicating | fault-injection test |
| RL2 | A crash between "sale written" and "delivery created" leaves `paid_not_delivered`, never a lost order | kill between steps |
| RL3 | The file is never served without a valid token | token test with wrong, expired and used-up tokens |
| RL4 | A refund arriving for an unknown payment is recorded, not dropped | orphan test |
| RL5 | The provider being down never blocks the owner's own screens | e2e with the provider stubbed down |
