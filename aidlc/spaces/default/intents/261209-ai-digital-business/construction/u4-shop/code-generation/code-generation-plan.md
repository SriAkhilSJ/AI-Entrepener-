# Code Generation Plan — u4-shop

## Summary

- Builds: manufacture, the buy page, checkout, the delivery link, the Sales screen, and the refund path.
- Touches: `src/foundation/shop/`, `src/app/{buy,download,go,sales}/`, `src/app/api/{checkout,webhook,deliver}/`, `tests/shop/`, one migration.
- Tests: about 70 — manufacture and refusal, webhook signature and replay, the four sale states, the download token, the redirect, and both buyer pages.

## Testing Contract

```json
{
  "version": 1,
  "methodology": "test-after",
  "source": "team",
  "ordering": "Implement each part, then write and run its tests for the important paths before the change is merged.",
  "scope": "mvp",
  "test_strategy": "standard",
  "project_type": "greenfield",
  "applicable_notes": [
    {
      "layer": "org",
      "text": "We treat tests as a first-class deliverable in every Bolt. The specific\nmethodology (TDD, BDD, ATDD, or classic test-after) is affirmed at\npractices-discovery and recorded in `team.md` under this heading with explicit\n`Methodology` and `Ordering` fields; Code Generation resolves those fields\nindependently from coverage, tooling, and scope notes.\n\nWhen no posture has been affirmed, our default per scope is:\n- **Methodology**: test-after\n- **Ordering**: implement each applicable testable layer, then write and run\n  that layer's tests.\n- `mvp`, `enterprise`, `feature`, `infra` add an 80% line-coverage\n  floor and CI execution before merge.\n- `bugfix`, `security-patch` add a targeted regression for the specific\n  bug/vulnerability and require the existing suite to remain green.\n- `express` uses the Minimal strategy: requirement-driven unit tests (one per\n  requirement, with a happy-path floor per component); existing tests remain\n  green.\n- `poc`, `refactor`, `workshop`, `classic` add no extra new-test floor and require the\n  existing suite to remain green.\n\nThe active `Test Strategy` still applies in every scope and determines test\nvolume/types. Scope floors are additive; they never reduce or replace the\nselected strategy.\n\nBuild and Test verifies defined coverage floors and affirmed quality targets;\nthey may not be weakened to make a step pass.\n\nAffirm a stricter posture in `team.md` if the team commits to one."
    },
    {
      "layer": "team",
      "text": "- **Methodology**: test-after\n- **Ordering**: Implement each part, then write and run its tests for the important paths before the change is merged.\n- Priority: the approval boundary, the publish step and the money path. Decorative screens do not need tests in version one.\n- Existing tests must stay green when a change lands."
    }
  ],
  "obligations": {
    "strategy": "standard",
    "strategy_volume": [
      "Five to eight tests per component.",
      "Unit tests plus integration tests for key boundaries.",
      "Add E2E, performance, or security tests when requirements demand them."
    ],
    "scope_floor": [
      "Meet an 80% line-coverage floor.",
      "Run the selected tests in CI before merge."
    ],
    "combination_rule": "Apply every selected-strategy obligation and every scope-floor obligation; neither replaces the other, and a targeted scope regression may add the narrowest necessary test type beyond the strategy default."
  },
  "plan_profile": {
    "methodology": "test-after",
    "runner_step": "Bootstrap the minimal test runner/configuration and record the exact unit-scoped command.",
    "runner_ready_before_first_test": true,
    "testable_layers": [
      "Data model / database behavior",
      "Repository / data access",
      "Business logic",
      "API / endpoint",
      "Frontend behavior"
    ],
    "steps": [
      "Project structure and production configuration skeleton.",
      "Bootstrap the minimal test runner/configuration and record the exact unit-scoped command.",
      "Data model / database behavior - implement.",
      "Data model / database behavior - write and run its tests after implementation.",
      "Repository / data access - implement.",
      "Repository / data access - write and run its tests after implementation.",
      "Business logic - implement.",
      "Business logic - write and run its tests after implementation.",
      "API / endpoint - implement.",
      "API / endpoint - write and run its tests after implementation.",
      "Frontend behavior - implement.",
      "Frontend behavior - write and run its tests after implementation.",
      "Environment/build configuration.",
      "Documentation and traceability."
    ]
  },
  "input_sha256": "sha256:a7e6693a70f5e9e7b02e8a8422c387b929c36c970e15fdc457d03faf52e634db",
  "contract_sha256": "sha256:f6a78ccf58c826f8ac577c11cea89bf9042efaf56157ec0ec0e3607d585ed6a2"
}
```

## What this plan will not touch

The owner's four files, and u1's queue, rules, clock, facts and settings beyond the calls its contracts define (`recordProduct`, `hold`, `publishSaleFact`, `registerJob`). A needed change inside u1 is reported, not made.

---

## Step 1 — Structure and configuration

- [x] `src/foundation/shop/` with the modules from `nfr-design/logical-components.md`
- [x] `.env.example` gains `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PRODUCT_BUCKET`, `RAZORPAY_LIVE`
- [x] `src/shared/env.ts` gains the provider-key check (absent = checkout and webhooks fail with one sentence; the app still serves)

## Step 2 — Test runner for this unit

- [x] `tests/shop/stub-provider.ts` — a recorded provider: order creation, signed webhook, forged webhook, refund
- [x] `tests/shop/fixtures.ts` — a product, a sale, a delivery, a click-out
- [x] Record the exact unit-scoped commands in `unit-test-instructions.md`

## Step 3 — Data model

- [x] `product`, `sale`, `delivery`, `click_out`, `refund`, `link_token` exactly as `entities.md` defines, with `sale.providerPaymentId` and `refund.providerRefundId` unique, `delivery.tokenHash` unique, `sale.factPending`
- [x] `drizzle/0004_shop.sql` — additive only

## Step 4 — Data model tests

- [x] `tests/shop/schema.test.ts` — the unique keys, the sale states, the `factPending` flag

## Step 5 — Repository layer

- [x] `src/foundation/shop/store.ts` — products, sales, deliveries, click-outs, refunds, link tokens; `salesAwaitingFact()`

## Step 6 — Repository tests

- [x] `tests/shop/store.test.ts` — one sale per payment id; a token hash round-trips; `factPending` sales are found

## Step 7 — Business logic

- [x] `provider/razorpay.ts`, `provider/signature.ts` — the adapter and HMAC over the raw body
- [x] `pdf.ts` — a deterministic PDF from the listing's body
- [x] `manufacture.ts` — build, guardrail, store, record (C6d), hold on refusal
- [x] `links.ts` — token resolution, click-out, stored-target redirect
- [x] `checkout.ts` — create a provider order
- [x] `delivery.ts` — create, count, stream; the four checks
- [x] `registration.ts` — registers `manufacture`

## Step 8 — Business logic tests

- [x] `tests/shop/manufacture.test.ts` — ready, refused, missing file, price from owner and from ladder
- [x] `tests/shop/webhook.test.ts` — valid, forged, replayed, oversized, unknown product, refund orphan
- [x] `tests/shop/delivery.test.ts` — wrong, expired, used-up tokens; no storage URL in the response
- [x] `tests/shop/links.test.ts` — stored target only; `?url=` ignored; click-out never a sale
- [x] `tests/shop/money.test.ts` — sale + delivery facts written; `paid_not_delivered` writes no delivery fact; `factPending` retried

## Step 9 — API routes

- [x] `src/app/api/checkout/route.ts`, `src/app/api/webhook/payment/route.ts`, `src/app/api/webhook/refund/route.ts`, `src/app/api/deliver/route.ts` (owner only)
- [x] `src/app/go/[token]/route.ts`, `src/app/buy/[token]/page.tsx`, `src/app/download/[token]/page.tsx`, `src/app/sales/page.tsx`

## Step 10 — API tests

- [x] `tests/api/checkout.test.ts` — a rate-limited public route; a live provider refused without `RAZORPAY_LIVE`
- [x] `tests/api/webhook-route.test.ts` — 401 on a bad signature, 200 on a replay with no write
- [x] `tests/api/deliver.test.ts` — 401 without a session; one tap delivers

## Step 11 — Frontend

- [x] The buy page, the download page, and the Sales screen with the attention list first

## Step 12 — Frontend tests

- [x] `tests/e2e/buy.spec.ts` — renders, price as text, axe WCAG 2.1 AA
- [x] `tests/e2e/sales.spec.ts` — PAID, NOT DELIVERED first, the fix works, click-outs separate

## Step 13 — Build configuration

- [x] CI gains the shop suites and the no-live-provider guard
- [x] `npm run ci` green, coverage floor on the full suite

## Step 14 — Documentation and traceability

- [x] `traceability.json`, the README section, and the "built beyond upstream" note

---

## Deliberately left out

Drafting (u3), publishing (u2), the dashboard (u5). No refund issuance, ever.
