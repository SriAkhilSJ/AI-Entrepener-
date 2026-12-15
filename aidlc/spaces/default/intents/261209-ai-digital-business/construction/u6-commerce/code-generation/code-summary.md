# Code Summary — u6-commerce

## What was built

U6 Commerce adds the project-scoped commerce and customer-data unit: offers/listings
with U4 approval binding, signed checkout and payment webhook sale confirmation,
private 7-day/5-download deliveries, durable consume-only refunds with provider
reconciliation and owner manual resolution, affiliate links and `/go/<token>`
clicks, commission imports, content deals, privacy export/deletion and retention,
the transactional C7 fact outbox, bounded tick jobs, owner routes, public routes
and compatibility dispatchers that keep the retired-shop tests green.

Migration `drizzle/0011_u6_commerce.sql` adds fifteen additive `commerce_`-prefixed
tables; retired tables (`sale`, `refund`, `delivery`, `click_out`, `publication`,
`comment`) and retired modules are untouched.

## Files created/modified

| Area | Files |
|---|---|
| Schema/migration/test setup | `drizzle/0011_u6_commerce.sql`, `src/foundation/db/u6-schema.ts`, `src/foundation/db/schema.ts`, `src/db/schema.ts`, `tests/setup.ts` (`clearU6Tables`, test payment env) |
| Existing seam adjustment | `src/foundation/media/store.ts` — `hasDeliveredSale` now also refuses deleting a `product_file` referenced by a `Delivered` `commerce_sale` (C6 / BR6.4); retired-shop behavior unchanged |
| Foundation modules | `src/foundation/commerce/{config,errors,repo,runtime,paymentClient,listing,checkout,webhook,delivery,refund,refundKey,affiliate,commissionImport,contentDeal,privacy,retention,outbox,tick}.ts` |
| Public/owner routes | `src/app/api/webhooks/payment/route.ts`, `src/app/api/buy/[token]/checkout/route.ts`, `src/app/api/commerce/[offers,listings,listings/[listingId]/approval,affiliate-links,commissions,content-deals,sales,sales/[saleId]/delivery,refunds,refunds/[refundId]/resolve,privacy/policies,privacy/requests,ops,tick]/route.ts`, `src/app/api/commerce/shared.ts`, `src/app/api/commerce/delivery/[deliveryId]/route.ts` |
| Compatibility/public UI | `src/app/buy/[token]/page.tsx`, `src/app/buy/[token]/commerce-pay-button.tsx`, `src/app/go/[token]/route.ts`, `src/app/api/tick/route.ts` (U6 reserved slice, existing keys preserved) |
| Tests | `tests/commerce/{schema,repo,paymentClient,listing,checkout,webhook,delivery,refund,affiliate,commissionImport,contentDeal,privacy,retention,outbox,tick,nfr-verification}.test.ts`, `tests/commerce/helpers.ts`, `tests/api/{u6-commerce,u6-webhook,u6-public,u6-tick}.test.ts` |
| Docs | `README.md` U6 section, this summary, `source-manifest.json`, `traceability.json` |

## Key implementation decisions

- **Schema additions (plan Assumptions):** `commerce_listing.review_item_id` and
  `approval_id`, `commerce_refund.refund_ref`, `operation_key`,
  `dispatch_started_at`, `refund_state` values `Dispatching`/`Uncertain`, and the
  partial unique index `commerce_refund(sale_id) WHERE state IN
  ('Requested','Dispatching','Uncertain','Processing')`.
- **U4 binding:** listing create/edit computes the canonical preview and
  `reviewContentHash('listing', preview)`, calls `reviewDesk.submitReviewItem`,
  and never approves a ReviewItem; public preview and checkout re-read
  `getReviewItem`/`getApproval` and require Approved/Active exact
  version/contentHash.
- **Checkout vs sale:** checkout requests/consumes a single-use U4 sell
  authorization before `PaymentClient.createCheckout`, writes only a Pending
  Checkout (+30 min), never a Sale. Sale is created only by the signed payment
  webhook; deterministic `pay:<event.id>` WebhookEvent dedupe is written in the
  same transaction as Sale/Checkout/outbox/audit.
- **Durable refunds:** `Requested` row + stable `operation_key = "u6r-" +
  refundId` (40 chars, Razorpay-safe) is committed before auth consumption and
  provider call; `Dispatching` + `dispatch_started_at` is claimed by a
  conditional single-row update before `PaymentClient.refund`
  (`POST /v1/payments/{provider_payment_id}/refund`, `X-Refund-Idempotency` and
  `receipt` identical to operation key). Stale `Requested` rows recover to
  Failed `APPROVAL_STALE` with zero provider calls. Reconciliation is read-only:
  `getRefund` when `refundRef` is known, else `lookupRefund` over
  `GET /v1/payments/{payment_id}/refunds` exact receipt+payment+amount+currency
  match; `NotFound`/`Ambiguous`/`Unavailable` stay Uncertain and never
  auto-release. Only explicit owner `confirm_not_refunded` after a fresh
  NotFound releases the Sale. Signed `refund.processed` requires
  `receipt === local.operation_key` plus payment/amount/currency/provider refund
  id consistency; mismatch leaves state/refundedMinor unchanged and audits
  `refund.webhook_mismatch`. Direct webhook Succeeded uses
  `webhook-<providerRefundId>` only when no local operation exists. Atomic
  `applyRefundSucceededTx` increments `refundedMinor` once under row locks.
- **Delivery:** private link token comes only from U2 MediaStore
  `deliveryLink` (60 s timeout -> 503 `DELIVERY_UNAVAILABLE`, no mutation);
  downloads atomically increment under `download_count <= max_downloads`;
  expiry/exhaustion/revocation/invalid-token refusals never mutate counts.
- **Compatibility dispatchers:** `/buy/[token]` tries U6 preview first and falls
  back to the retired buy page for legacy tokens; `/go/[token]` handles U6
  active/inactive tokens first and falls back to `openLink`; `/api/tick` runs
  the U6 <=10 s reserved slice after U5/U4 and keeps existing response keys.
- **C7 outbox:** click/sale/commission facts use exact deterministic factIds and
  closed payloads, inserted in the same transaction as domain rows; async drain
  caps 200 facts, 40 s start cutoff, `min(5 s, 45 s - elapsed)` C7 timeout and
  exponential backoff 30 s..1 h. No inline `recordFact`.
- **Config:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
  are read only from server env in `config.ts`; no secret is committed or logged;
  tests use stubs and a test webhook secret from `tests/setup.ts`. Production v1
  is pinned to Render free web service with free keep-alive; Vercel Hobby is
  previews only; no paid service/new dependency.

## Deviations from the plan

- The plan named the U6 delivery enum `delivery_state`; the retired schema already owns `delivery_state`, so U6 uses `commerce_delivery_state` with the same five values (`Issued`, `Downloaded`, `Exhausted`, `Expired`, `Revoked`) to avoid touching retired objects and avoid enum-name collision.
- `src/foundation/media/store.ts` (`hasDeliveredSale`) was extended additively so C6 `deleteMedia` refuses deleting a `product_file` referenced by a `Delivered` `commerce_sale`, as required by BR6.4/C6; existing retired-shop behavior and tests remain unchanged. This path is listed in `source-manifest.json`.
- `tests/setup.ts` also sets test-only payment-related env defaults (test webhook secret/keys) alongside `clearU6Tables`; no production secret is committed.
- Code review iteration 1 fixes: all non-terminal refund transitions are state-conditional (`updateUnresolvedRefund`, terminal Succeeded/Failed never overwritten by late reconcile/manual result); retention sweep uses the injected wall clock/budget seam; internal failure logs use closed `shop.job_failed`/`shop.request_failed` shapes added to `nfr-design/observability-design.md` and `nfr-requirements/observability-requirements.md` (closed reasonCode, no free-text message; unexpected route failures return closed `DELIVERY_UNAVAILABLE` 503); privacy GET is read-only and export retrieval only runs through the CSRF write action, `processDataRequest` requires state `Requested`; `media/store.ts` delivered-sale guard fails closed on DB error. Iteration 2 follow-up: payment webhook and `/go` route unexpected-error catches also use closed `shop.request_failed` route labels `payment_webhook`/`go_redirect` (no `payment.webhook_failed`/`shop.go.crashed` free-text events); NFR source assertion covers both files.

## Test coverage summary

- Unit command: `npx vitest run tests/commerce tests/api/u6-commerce.test.ts tests/api/u6-webhook.test.ts tests/api/u6-public.test.ts tests/api/u6-tick.test.ts`
  — 20 files, 144 tests passed on PGlite.
- Covers schema/constraints/indexes, repository/project isolation/pagination,
  C11 adapter mocked fetch and lookup exact matching, listing/U4 binding, checkout
  authorization/expiry, webhook 401/400/404/200 + replay/concurrency + refund
  receipt mismatch/direct Succeeded, delivery 7d/5/timeout/exhaustion/expiry/
  revocation, durable refund recovery/stale-Requested/race/manual resolution and
  late reconcile/manual result vs committed-Succeeded guard, injected-clock
  retention sweep, closed failure log shapes,
  affiliate/commission/content-deal/privacy/retention/outbox/tick, NFR
  code set/hash vectors/module graph/planted PII-secret checks/timing, owner and
  public routes with CSRF/session/CSRF/rate-limit/cross-project isolation.
- `npm run typecheck` clean. `npx eslint` on changed U6 files has no errors.
- Existing regression spot checks (tick, U5 tick, shop links, content review,
  API tick) passed. Build/Test/checkpoint owns the full `npm run typecheck &&
  npm run lint && npm run test:coverage && npm run build` gate; this stage ran
  only the U6 unit command and targeted regressions (no live provider/Meta/Instagram
  call, coverage thresholds untouched).

## Deliberately left out

U8 owner console screens, U7 learning analysis, U9 CI/deploy/observability
packaging, live provider credential setup/rotation and Instagram connection;
retired modules/tables/tests unchanged. U8 owns the C14 `authorizeRefund` mint;
U6 consumes only the authorizationId it minted. U5 owns Instagram DM sending/
window and consumes U6 `resolveShareableLink`/`getRetentionPolicy`; U6 never
writes `instagram_*` tables.
