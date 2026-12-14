# CI/CD Pipeline — u4-shop

## 1. What the pipeline gains

| Step | Command | Blocks merge? | Why |
|---|---|---|---|
| Shop unit tests | `npx vitest run tests/shop` | yes | manufacture, links, checkout, delivery |
| Webhook signature suite | `npx vitest run tests/shop/webhook.test.ts` | yes | forged, replayed, oversized, unknown product |
| Delivery suite | `npx vitest run tests/shop/delivery.test.ts` | yes | wrong, expired, used-up tokens; no storage URL leaks |
| Redirect suite | `npx vitest run tests/shop/links.test.ts` | yes | a target from the request is ignored |
| Buyer pages | the existing Playwright + axe step | yes | both public pages join the scan |
| Coverage floor | the existing 80% line check | yes | unchanged |

## 2. What the pipeline must never do

| Never | Why |
|---|---|
| Call the real provider | it would create real orders on every push |
| Hold a live key | a CI key that can take money is a liability |
| Send a real webhook | the stub signs with a test secret |
| Print a token or a card-shaped string | the redaction test would fail anyway |

The guard: a test that constructs a live provider without `RAZORPAY_LIVE=1` fails loudly.

## 3. Deployment

| Fact | Consequence |
|---|---|
| a new additive migration | runs before the new code serves traffic |
| four new environment variables | missing ones make checkout and webhooks fail with one sentence; the rest of the app keeps working |
| two public routes | the first time this app is reachable without a login |
| a private bucket | created once by hand, recorded in the runbook |

## 4. Rollback

| Failure | Rollback |
|---|---|
| the new code breaks checkout | redeploy the previous commit; the migration is additive |
| a webhook bug writes bad sales | the rows are visible and correctable; the fold recomputes from facts, so fixing the fact fixes every screen |
| the provider key is wrong | rotate it; no deploy needed |
| a public route misbehaves | disable it at the route level; the owner's screens are unaffected |

## 5. The manual gate before the first real rupee

1. With test mode on, buy your own product with a test card. Confirm the sale appears, the file downloads, and the count is 1.
2. Force a delivery failure (remove the file) and confirm PAID, NOT DELIVERED appears and the one-tap fix delivers it.
3. Send a refund from the provider dashboard and confirm the sale leaves the total.
4. Send a forged webhook with `curl` and confirm 401 and no sale.
5. Open a download link twice, then five times, then once more, and confirm the sixth says it is used up.
