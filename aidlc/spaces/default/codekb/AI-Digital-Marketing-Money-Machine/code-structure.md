# Code Structure — AI Founder

## Repository layout

```
.
├── src/
│   ├── app/            Next.js App Router: pages, client components, route handlers
│   ├── db/             schema, engine switch, index register, seed/reset
│   ├── foundation/     the five units, one folder per capability
│   ├── shared/         Result/Failure, errors, redacting logger, zod boundary schemas, env access
│   ├── ui/             four presentational components + design tokens
│   └── middleware.ts   edge origin check + cookie signature
├── tests/              vitest suites by layer, Playwright e2e, shared fixtures
├── drizzle/            generated SQL migrations 0000–0006 and snapshots
├── scripts/            quality-probe.mjs (one-off, not part of the app)
├── demo/               static HTML design demo (not built, not linted)
├── .github/workflows/  one CI job
├── package.json, tsconfig.json, next.config.mjs, eslint.config.mjs
├── vitest.config.ts, playwright.config.ts, drizzle.config.ts
├── README.md, .env.example, AGENTS.md, opencode.json
```

20,160 lines of TypeScript/TSX under `src/`, 15,915 under `tests/`; 89 files under
`tests/` of which 71 are vitest suites and 10 are Playwright specs.

## File classification

### `src/app` — pages, route handlers, client components

| File | Category | Responsibility |
|---|---|---|
| `layout.tsx` | Controller/View | Shell; reads pause, heartbeat and connection to render four site-wide banners |
| `page.tsx` | Controller/View | Dashboard; owner check then `dashboardView`, embeds `/weekly` and `/sales` in `Suspense` |
| `blocks.tsx` | View/Utility | Money, reach, waiting, today blocks; `CLICKS_DEFINITION` copy |
| `nav.tsx` | View | Navigation links |
| `run-now-button.tsx` | Client/View | One press → `POST /api/run`; prints the run's own sentence in a live region |
| `queue/page.tsx` | Controller | `listQueue` + `suggestedSlot` |
| `queue/queue-board.tsx` | Client/View | Approve with a time picker, edit, reject, re-time, "did it post?" |
| `activity/page.tsx` | Controller | `readActivity`, 100 newest |
| `weekly/page.tsx` | Controller | `weeklyView`, previous sales, spend, pause summary |
| `weekly/last-change-card.tsx`, `weekly/pause-summary.tsx` | View | The measured change; the two paused choices |
| `sales/page.tsx` | Controller | `retryPendingFacts` + `reconcilePayments`, then overview, fold, refunds, orphans |
| `sales/needs-attention.tsx`, `sales/resend-link.tsx` | Client/View | PAID-NOT-DELIVERED list and one-tap deliver; re-send a link |
| `settings/page.tsx`, `settings/settings-form.tsx` | Controller + Client | Niche, cap, pause/resume, export link |
| `connection/page.tsx`, `connection/connection-panel.tsx` | Controller + Client | Three states, paste/verify/disconnect, history |
| `setup/page.tsx`, `setup/setup-steps.tsx` | Controller + Client | Connect step (informational) and niche save |
| `signin/page.tsx`, `signin/signin-form.tsx` | Controller + Client | One account, no sign-up |
| `buy/[token]/page.tsx`, `buy/[token]/pay-button.tsx` | Controller + Client | Buyer page; pay posts to `/api/checkout` |
| `download/[token]/page.tsx` | Controller | Four delivery checks, order reference, download button |
| `api/auth/route.ts` | Controller | `POST` sign in / sign out |
| `api/queue/route.ts` | Controller | `POST` five owner actions |
| `api/settings/route.ts` | Controller | `GET` settings; `POST` setNiche, setDailyTokenCap, pause, resume |
| `api/run/route.ts` | Controller | `POST` manual run, owner-only, one a minute |
| `api/tick/route.ts` | Controller | `POST` clock; tick token; registers u2/u3/u4 handlers |
| `api/connection/route.ts` | Controller | `GET`, `POST`, `DELETE` the Instagram link |
| `api/plan-change/route.ts` | Controller | `POST` revert, changeNiche, stop |
| `api/checkout/route.ts` | Controller | `POST` create a provider payment link |
| `api/deliver/route.ts` | Controller | `POST` owner delivers a paid order |
| `api/download/[token]/route.ts` | Controller | `GET` stream the file, count the download |
| `api/export/route.ts` | Controller | `GET` stream the JSON export |
| `api/health/route.ts` | Controller | `GET` app/db/lastTickAt/version |
| `api/webhook/payment/route.ts`, `api/webhook/refund/route.ts` | Controller | `POST` signed provider events |
| `go/[token]/route.ts` | Controller | `GET` click-out then redirect to the stored target |

### `src/db`

| File | Category | Responsibility |
|---|---|---|
| `schema.ts` | Model/Entity | 34 tables, 24 enums, checks, indexes, relations, inferred types |
| `client.ts` | Configuration/Repository | One handle, two engines; `setDb` test seam; `withTransaction` |
| `indexes.ts` | Configuration | The readable index register asserted against `pg_indexes` |
| `seed.ts` | Test/Fixture | Deterministic fixtures; `reset`; refuses `NODE_ENV=production` |

### `src/foundation/auth`

`guard.ts` (middleware/authority: branded `OwnerSession`), `session.ts` (HMAC
cookie over a DB row, 30 days, 1-minute touch), `password.ts` (argon2id via native
bindings, PHC parsing), `rate-limit.ts` (Postgres bucket, 5/min default),
`request.ts` (JSON read, same-origin, session read, constant-time compare,
response helpers). Categories: Service/Utility plus one Middleware.

### `src/foundation/workspace`

`settings.ts` — the one row: niche, model block, daily token cap, pause/resume.
`getSettings` requires an `OwnerSession`; `pause` accepts any actor; `resume`
requires the owner.

### `src/foundation/queue`

| File | Category | Responsibility |
|---|---|---|
| `states.ts` | Model | The 11 states, the 11 decisions, the 16 events, state sets |
| `transitions.ts` | Model/Service | The transition table as data plus a pure lookup |
| `decide.ts` | Service | `enqueue`, `approve`, `edit`, `reject`, `reapprove`, `resolveUnknown`, `waitingItems`, `rejectionsSince` |
| `take.ts` | Repository/Service | `peekDue`, `takeApproved` (atomic consume), attempts, C2 result, decisions, `listQueue`, `recordProduct` |
| `sweep.ts` | Service | Expire (48 h), missed (1 h), stranded (15 min), plan-change apply, `hold` |
| `readiness.ts` | Service | Per-kind readiness with injectable ports |
| `suggestion.ts` | Service | Suggested posting time from history, owner choices, or 18:00 IST fallback |

### `src/foundation/rules`

`rules.ts` — R1–R7 as data over `{text, claims}` with plain sentences;
`check.ts` — one check, three moments (`draft`, `product`, `publish`), writes a
`finding` and an activity line, fails closed.

### `src/foundation/facts`

`write.ts` (idempotent fact writers), `read.ts` (`factsSince` across five tables
on their own timestamps, `approvedPlanChangesSince`), `fold.ts` (`foldMoney`,
`moneySummary`, `foldReach`, `reachSummary`, `usageSummary`, `tokensUsedOn`,
`estimateCost`, `dateKeyInIst`, the ₹500 cap).

### `src/foundation/clock`

`registry.ts` (jobs + ports, module-global registry), `tick.ts` (the ordered tick,
IST helpers, `triggerManufacture`, `startRun`, `maintenancePass`), `pending.ts`
(pending manufacture triggers stored whole, drained after resume).

### `src/foundation/chronicle`

`append.ts` — append-only activity log, heartbeat write and 30-minute health read,
activity reads, `hasActionSince`.

### `src/foundation/voice`

| File | Category | Responsibility |
|---|---|---|
| `connection.ts` | Service | `not_connected` / `connected` / `needs_reauthorisation`; connect, disconnect, `markNeedsReauthorisation`, `tokenFor` |
| `publish.ts` | Service | The publish handler: idempotence, connection, text/hashtags/buy-link/image checks, one platform call, C2 report |
| `read.ts` | Service | Reconcile pending publications, apply owner answers, comments cursor, reach cadence, single-flight |
| `store.ts` | Repository | `account_link`, `connection_check`, `publication` rows |
| `platform/client.ts` | Adapter | Graph HTTP: verify, container, publish, reply, comments, insights, image HEAD |
| `platform/credentials.ts` | Utility | AES-256-GCM encrypt/decrypt, token normalisation, secret scrubbing |
| `platform/shapes.ts` | Model | zod shapes for Graph answers, plain-sentence mapping |
| `registration.ts` | Configuration | Registers `publish` and `read` |

### `src/foundation/mind`

| File | Category | Responsibility |
|---|---|---|
| `run.ts` | Service | One run: pause, budget, facts, angle, model call, caps re-check, trim, check, queue, record; run lease |
| `drafts.ts` | Service | Completeness, source validation (https, allowlist, DNS, no redirect, 5 s), price ladder, limits, C4 hand-off |
| `model/client.ts` | Adapter | OpenAI-compatible chat call, 45 s, live-host refusal, failure sentences |
| `model/prompt.ts` | Utility | Fixed prompt shape with untrusted comment block |
| `model/shapes.ts` | Model | zod draft schemas; a model-written price is not a field |
| `angle.ts` | Service | Exactly one angle: playbook, approved change, a follower's question, or a new test |
| `image.ts` | Utility | 5×7 font, template painting, hand-written JPEG encoder, local/R2 store |
| `playbook.ts` | Service | `uses`/`wins` per pattern, confidence, retirement, `advancePlaybook` |
| `weekly.ts` | Service | Week bounds, `summariseFacts`, gate values, weakest gate, proposal/revert, measure outcome, `weeklyView` |
| `stopLoss.ts` | Service | Four-week counter, one pause write, `resetOnOwnerResume` |
| `store.ts` | Repository | `run`, `playbook_entry`, `weekly_analysis`, `plan_change`, `stop_loss_state`, `run_lease` |
| `registration.ts` | Configuration | Registers `run` and `missed_run`, holds the test seam for the run context |

### `src/foundation/shop`

| File | Category | Responsibility |
|---|---|---|
| `manufacture.ts` | Service | Listing → PDF → product guardrail → store → `stat` → product rows → buy token |
| `pdf.ts` | Utility | Minimal PDF writer and text extraction for the guardrail |
| `storage.ts` | Adapter | `ProductStore` port; local directory or R2 with hand-signed SigV4; `MAX_PRODUCT_BYTES` |
| `delivery.ts` | Service | Four checks, token mint/hash, `deliverSale`, fact ordering, re-send, streaming with `highWaterMark: 0`, `retryPendingFacts` |
| `checkout.ts` | Service | Resolve the buy token, call the provider, return the checkout URL |
| `provider/razorpay.ts` | Adapter | Payment link creation, payment listing, live-host refusal, 10 s timeout, no refund member |
| `provider/signature.ts` | Utility | HMAC-SHA256 over raw body, constant time, 64 KB cap, capped body read |
| `webhooks.ts` | Service | Gate, parse, confirmed-payment rule, sale insert, orphan handling, refund recording, `reconcilePayments` |
| `links.ts` | Service | Buy and affiliate tokens, `/go` resolution, click-out fact |
| `store.ts` | Repository | `shop_product`, `sale`, `delivery`, `link_token`, `click_out`, `refund`, `shop_orphan`, Sales-screen reads |
| `registration.ts` | Configuration | Registers `manufacture` |

### `src/foundation/face`

`dashboard.ts` (four parallel reads + pause + freshness, no arithmetic),
`format.ts` (paise → ₹ with Indian grouping, IST stamps, plurals; deliberately
without `Intl`), `export.ts` (per-table field allowlists, batched generator, the
exclusion note).

### `src/shared`

`result.ts` (the one `Failure` shape), `errors.ts` (plain message catalogue),
`logger.ts` (single redacting logger), `schemas.ts` (every boundary payload and
the C4 refusal), `env.ts` (required vs optional variables, per-unit config
readers, the model/payment sentences).

### `src/ui`

`banner.tsx`, `button.tsx`, `empty.tsx`, `field.tsx`, `tokens.css`.

## Code patterns used consistently

- **`Result<T, Failure>` everywhere.** No boundary throws; routes map failures to
  status codes; `failWith(code, sentence, retryable)`.
- **Plain sentences as product copy.** Error messages are written for the owner,
  centralised in per-module `*_SENTENCES` objects and quoted in tests.
- **Dependency injection by setter, not by branch.** `setMindContextFactory`,
  `setVoiceContextFactory`, `setShopContextFactory`, `setCheckoutProviderFactory`,
  `setReconcileProviderFactory`, `setOwnerAnswerApplier`, `setDb`. Production code
  contains no `if (test)` path.
- **Ports for cross-unit reads.** `ReadinessPorts`, `ImageStore`, `ProductStore`,
  `PlatformClient`, `ModelClient`, `PaymentProvider`.
- **Data over control flow.** Transition table, rule list, index register, export
  field map, price ladder, funnel options — all arrays/records a test can walk.
- **Time is an argument.** `now: Date` is passed into nearly every function; only
  routes and pages call `new Date()`.
- **Idempotence by unique key.** Every fact `eventId`, `providerPaymentId`,
  `weekStart`, `attemptId` on `publication`, one open attempt per item.
- **Server components read, client components write.** Client files are the only
  `'use client'` modules and all go through `fetch` to a route handler.
