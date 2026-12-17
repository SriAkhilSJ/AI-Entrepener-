# API Documentation — AI Founder

Every handler is a Next.js App Router `route.ts` returning `Response`. All JSON
answers share one shape: success `{ ok: true, ... }`, failure
`{ ok: false, error: { code, message, retryable } }` (`src/shared/result.ts`,
`foundation/auth/request.ts`). Every response sets `cache-control: no-store`
except the file streams, which set it explicitly.

## Cross-cutting authentication

| Check | Mechanism | Applies to |
|---|---|---|
| Owner session | `ai_founder_session` cookie = opaque id + HMAC-SHA256 over it; a `session` row with server-side expiry (30 days, refreshed at most once a minute); `requireOwner` mints a branded `OwnerSession` | Every owner route and protected page |
| Same origin | `Origin` header must equal `APP_ORIGIN` on POST/PUT/PATCH/DELETE (`assertSameOrigin`) | Every write route except `/api/tick`, `/api/webhook/*`, and the edge public list |
| Tick token | `X-Tick-Token` compared in constant time to `TICK_SECRET` | `POST /api/tick` |
| Provider signature | `x-razorpay-signature` = HMAC-SHA256 over the **raw** body with `RAZORPAY_WEBHOOK_SECRET`, constant-time, 64 KB cap | `/api/webhook/payment`, `/api/webhook/refund` |
| Rate limit | Postgres bucket per `x-forwarded-for` / `x-real-ip` | Sign-in 5/min, connection 5/min, manual run 1/min, checkout 6/min, download 6/min, `/go` 6/min, webhooks 60/min |
| Public by design | No session | `/api/health`, `/api/tick`, `/api/webhook/*`, `/api/checkout`, `/api/download/[token]`, `/go/[token]` |

Edge `middleware.ts` redirects unauthenticated requests for `/queue`, `/activity`,
`/settings`, `/setup`, `/weekly` and `/sales` to `/signin`, and refuses a write
whose `Origin` is missing or wrong unless the path is `/api/health`, `/api/tick`,
`/api/auth`, `/api/webhook*` or `/api/checkout`.

---

## 1. `POST /api/auth` — sign in / sign out

- **Auth**: none (same-origin required). Rate limit `signin:<address>` 5/min.
- **Request** (`authActionSchema`): `{ action: 'signin', email, password }` or
  `{ action: 'signout' }`.
- **Success**: `200 { ok: true }` plus `Set-Cookie: ai_founder_session=...; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`.
- **Failures**: `400 INVALID_INPUT`, `401 UNAUTHENTICATED` with the fixed sentence
  "That email or password is not right.", `429 RATE_LIMITED`, `500 SECRET_MISSING`
  when `SESSION_SECRET` is absent, `503 DB_UNAVAILABLE`.
- **Notes**: the rate limit is checked before the password is touched; a successful
  sign-in resets the bucket; sign-out deletes the session row and clears the cookie.

## 2. `POST /api/queue` — the owner's five actions

- **Auth**: owner session; same-origin.
- **Request** (`queueActionSchema`, discriminated on `action`):

| action | Body | Effect |
|---|---|---|
| `approve` | `queueItemId`, `scheduledFor` | `waiting → approved`, writes an `approve` decision carrying the approved body |
| `edit` | `queueItemId`, `body` | replaces text; after approval it ends the approval and clears the time |
| `reject` | `queueItemId`, `reason` | `waiting/approved → rejected`, records the owner's words |
| `reapprove` | `queueItemId`, `scheduledFor` | `held/missed/reschedule_required → approved`; on a held listing re-fires manufacture |
| `resolveUnknown` | `queueItemId`, `posted`, optional `scheduledFor` | posts → `published`; not posted → two decisions and a new time |

- **Success**: `200 { ok: true, changed: boolean }`; `reapprove` adds
  `manufactureFired`.
- **Failures**: `400` with the queue's own sentence (`SCHEDULE_MISSED`,
  `INVALID_INPUT`, `REFUSED`, `NOT_FOUND`), `401 UNAUTHENTICATED`, `403` origin,
  `503 DB_UNAVAILABLE`.
- **Side effects**: one or two `decision` rows, the queue row, an activity line on
  reject; `resolveUnknown` also closes u2's `publication` (deferred to the next
  read pass if that write fails, logged and not surfaced as an error).

## 3. `GET` / `POST /api/settings`

- **Auth**: owner session; POST same-origin.
- **GET success**: `200 { ok: true, settings: { niche, nicheChangedAt, modelBaseUrl, modelName, keyRef (masked ••••abcd), dailyTokenCap, paused, pausedBy, pausedReason } }`.
- **POST request** (`settingsActionSchema`): `setNiche {niche}`,
  `setDailyTokenCap {dailyTokenCap ≥ 1000}`, `pause {reason}`, `resume`.
- **POST success**: `{ ok: true, changed }`, `setNiche` adds
  `appliesFrom: 'the next run'`, `pause`/`resume` return `{ ok, paused }`.
- **Failures**: `400 INVALID_INPUT`, `401`, `403`, `503`.
- **Notes**: `resume` also resets the stop-loss counter when it was non-zero.

## 4. `POST /api/run` — "Run now"

- **Auth**: owner session; same-origin; rate limit `run:manual` **1 per minute**.
- **Request**: no body read.
- **Success**: `200 { ok: true, started, runId, state, note, queued, tokensUsed }`.
- **Sentences**: an in-flight run answers "A run is already going." and does **not**
  spend the minute; a second press in the same minute answers with
  `MANUAL_RUN_RATE_SENTENCE` (`429 RATE_LIMITED`).
- **Failures**: `401`, `403`, `429`, `503` (`SECRET_MISSING`, `DB_UNAVAILABLE`).
- **Notes**: calls the same `runOnce(..., 'manual')` the scheduler's `run` handler
  uses, so pause, caps, limits and the DB lease all apply.

## 5. `POST /api/tick` — the clock

- **Auth**: `X-Tick-Token` only. No session, no body, and it cannot approve, edit,
  reject or change a setting.
- **Precondition**: in production a missing `TOKEN_ENCRYPTION_KEY` stops the tick
  with `500 SECRET_MISSING` naming the variable.
- **Success**: `200 { ok: true, at, paused, heartbeatAt, expired, missed, recovered, runMissed, applied, runStarted, drained, pendingRemaining, published, held, notReady, readStarted }`.
- **Failures**: `401 FORBIDDEN` (bad token), `500 ENGINE_ERROR`, `503`.
- **Registers** `publish`, `read` (u2), `run`, `missed_run` (u3), `manufacture`
  (u4) on each call when absent, so a test's stub survives.

## 6. `GET` / `POST` / `DELETE /api/connection`

- **Auth**: owner session; POST/DELETE same-origin and rate limited 5/min per address.
- **GET success**: `200 { ok: true, connection: { state, word, sentence, accountRef, displayName, tokenExpiresAt, newestCheck }, history: [{ outcome, detail, checkedAt }] }` — never a token.
- **POST request**: `{ token: string }`. Verifies with one Graph read call, then
  encrypts (AES-256-GCM, `v1.<iv>.<tag>.<ciphertext>`) and stores.
- **POST success**: `{ ok: true, connection }` in the `connected` state.
- **DELETE success**: `{ ok: true, connection }` in `not_connected`; the queue and
  history are untouched.
- **Failures**: `400` token refused or invalid, `401`, `403`, `429`,
  `503 PLATFORM_UNAVAILABLE` ("This build is not allowed to reach Instagram…") or
  `DB_UNAVAILABLE`.

## 7. `POST /api/plan-change` — the paused screen and the revert

- **Auth**: owner session; same-origin.
- **Request** (`planChangeActionSchema`): `revert {planChangeId?}`,
  `changeNiche {niche 1–200}`, `stop {reason 1–300}`.
- **Success**: `revert` → `200 { ok: true, queueItemId, proposed: true, applied: false, message }` (asking twice returns the same waiting item); `changeNiche` → `{ ok: true, niche, resumed: true, counter: 0 }`; `stop` → `{ ok: true, paused: true, reason }`.
- **Failures**: `400 REFUSED` ("Only a change the numbers call worse can be put
  back."), `400 INVALID_INPUT`, `401`, `403`, `503`.
- **Notes**: there is no `resume` member; resuming is "change the niche".

## 8. `POST /api/checkout` — ask the provider to collect

- **Auth**: none (public), same-origin, 6/min per address; creates **no sale**.
- **Request**: `{ token: string }` (the buy token).
- **Success**: `200 { ok: true, orderId, checkoutUrl, amountPaise, currency }`.
- **Failures**: `400`, `404 NOT_FOUND`, `429`, `503 PAYMENT_NOT_CONFIGURED` /
  `SECRET_MISSING` / `PRODUCT_BUCKET_MISSING` / `DB_UNAVAILABLE`.
- **Notes**: the amount comes from the stored product, never the request; the
  provider's keys are `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET`.

## 9. `POST /api/deliver` — the owner's one tap

- **Auth**: owner session; same-origin.
- **Request**: `{ saleId: uuid }`.
- **Success**: `200 { ok: true, state, downloadToken, sentence }` — the plaintext
  token exists only here, because only its SHA-256 hash is stored.
- **Failures**: `400`, `404 NOT_FOUND`, `401`, `403`, `503`.
- **Notes**: a delivered sale is re-sent (a new 72-hour link) and no second sale or
  fact is written; a refunded sale delivers nothing.

## 10. `GET /api/download/[token]` — the file

- **Auth**: none (the token is the credential); 6/min per address.
- **Success**: `200` with `content-type: application/pdf`,
  `content-disposition: attachment; filename="<title>.pdf"`, `no-store`,
  `x-order-ref`, `x-downloads-remaining`.
- **Failures (JSON)**: `404 LINK_UNKNOWN` ("This link isn't one I recognise."),
  `409 NOT_DELIVERED`, `410 LINK_EXPIRED` / `LINK_USED`, `429`, `500 FILE_MISSING`,
  `503`.
- **Notes**: the download is counted on the first byte pulled
  (`highWaterMark: 0`), so opening the page does not spend one of five; the storage
  key and bucket never reach the browser.

## 11. `GET /api/export` — the owner's copy of everything

- **Auth**: owner session (checked before any row is streamed).
- **Success**: `200` streaming `ai-founder-export-<YYYY-MM-DD>.json`
  (`content-disposition: attachment`).
- **Failures**: `401`, `503`. A read that fails mid-stream aborts the download; no
  partial file is kept.
- **Notes**: each table is read through an explicit field allowlist
  (`EXPORT_FIELDS`), excludes `account`, `session`, `rate_limit`, `account_link`,
  `delivery`, `link_token`, `run_lease`, and omits `workspace_settings.key_ref`.
  Only the record and byte counts are logged.

## 12. `GET /api/health`

- **Auth**: none.
- **Success**: `200 { app: 'ok', db: 'ok', lastTickAt, version }` only while the
  database answers; `503 { app: 'ok', db: 'fail', ... }` otherwise.
- **Notes**: no secrets; the banner and the smoke test read it.

## 13. `POST /api/webhook/payment`

- **Auth**: HMAC signature; 60/min.
- **Request**: the provider's raw JSON; capped at 64 KB (declared
  `content-length` checked first, real length checked again).
- **Success**: `200 { ok, status, sentence, duplicate?, orphan?, saleId?, state? }`.
- **Failures**: `401` bad signature ("That message could not be verified, so
  nothing changed."), `413` too large, `503` secret missing or DB down.
- **Notes**: only a **confirmed** payment is money (`status: 'captured'`, or the
  events `payment.captured` / `payment_link.paid` when no status is present); an
  unconfirmed event is acknowledged and ignored. Idempotent by `providerPaymentId`.
  A payment for an unknown product is stored as a `shop_orphan` with a sentence.

## 14. `POST /api/webhook/refund`

- **Auth**: HMAC signature; 60/min; same size cap.
- **Success**: `200 { ok, status, sentence, duplicate?, orphan?, saleId?, state }`.
- **Notes**: recording only — there is no refund call anywhere. A refund for a
  payment never seen becomes a refund orphan carrying the payment ref and amount;
  a later payment applies it. A refund for an undelivered sale writes no refund
  fact because that sale never counted.

## 15. `GET /go/[token]` — the public click-out (`src/app/go/[token]/route.ts`)

- **Auth**: none; 6/min per address.
- **Success**: `302` to the **stored** target (our `/buy/<token>` for a buy token,
  the affiliate's https address otherwise), `cache-control: no-store`.
- **Failures**: a small HTML sentence page — `404` unknown link, `429`, `503`.
- **Notes**: no query parameter is read, so `?url=` changes nothing. One
  `click_out` row and one `kind: 'click_out'` fact are written; never a sale.

---

## External contracts

### Instagram Graph API (`foundation/voice/platform/client.ts`)

- **Base**: `INSTAGRAM_GRAPH_BASE_URL` or `https://graph.facebook.com/v21.0`;
  `graph.instagram.com` is also supported (Instagram Login).
- **Auth**: `Authorization: Bearer <token>` header only; if the token would appear
  in the URL, the call is refused before `fetch`.
- **Transport**: 20 s timeout for API calls, 3 s for the image `HEAD`,
  `redirect: 'manual'` everywhere; a 3xx is a failure.
- **Calls**:
  - `GET /me/accounts?fields=name,instagram_business_account` (Facebook Login) or
    `GET /me?fields=id,username,expires_at` (Instagram Login) — verify a pasted token.
  - `POST /{ig-user-id}/media` (`caption`, `image_url`) — create a container.
  - `POST /{ig-user-id}/media_publish` (`creation_id`) — publish the container.
  - `POST /{comment-id}/replies` (`message`) — reply.
  - `GET /{ig-user-id}/comments?since=&limit=100` — comments.
  - `GET /{post-id}/insights?metric=impressions,like_count,comments_count,follows,saves,clicks`.
  - `HEAD <image url>` — the platform must be able to fetch the image anonymously.
- **Live guard**: a client for a real Graph host throws `LiveCallRefused` unless
  `INSTAGRAM_LIVE=1`.

### Model provider (`foundation/mind/model/client.ts`)

- **Endpoint**: `MODEL_ENDPOINT`, the **full** chat-completions URL (an
  OpenAI-compatible provider ends in `/v1/chat/completions`). `MODEL_ID` selects
  the model, `MODEL_API_KEY` authenticates.
- **Request**: `{ model, temperature: 0.4, response_format: { type: 'json_object' }, messages: [system, user] }`.
- **Response used**: `choices[0].message.content` (JSON text),
  `usage.prompt_tokens`, `usage.completion_tokens`.
- **Transport**: 45 s timeout, `redirect: 'manual'`.
- **Live guard**: hosts in `LIVE_MODEL_HOSTS` (openrouter.ai, api.openai.com,
  api.anthropic.com, generativelanguage.googleapis.com, api.mistral.ai,
  api.groq.com, velona.in) throw unless `MODEL_LIVE=1`.
- **Never logged**: the prompt and the answer; only model id, latency and tokens.

### Razorpay (`foundation/shop/provider/razorpay.ts`)

- **Base**: `https://api.razorpay.com`, Basic auth with key id + secret, 10 s
  timeout, `redirect: 'manual'`.
- **Calls**: create a payment link / collectible (`createOrder` → `orderId`,
  `checkoutUrl`, `amountPaise`, `currency`, `status`) and list payments in a window
  (`listPayments` → id, amount, currency, status, order id, email, contact, notes,
  created_at).
- **No refund member exists** on the `PaymentProvider` type.
- **Live guard**: a real-host client throws `LivePaymentRefused` unless
  `RAZORPAY_LIVE=1`.
- **Webhook contract**: header `x-razorpay-signature`, HMAC-SHA256 of the raw body
  with `RAZORPAY_WEBHOOK_SECRET`; events used are the payment entity
  (`id, amount, currency, status, order_id, email, contact, notes`) and the refund
  entity (`id, payment_id, amount, notes`). Product linkage rides in `notes`
  (`productId`, `queueItemId`, `linkToken`).

### Cloudflare R2

- **Public bucket** (`R2_PUBLIC_BASE_URL`): post images at 1080×1350, fetched
  anonymously by Instagram; the publish path refuses any image URL whose host is
  not this bucket's.
- **Private bucket** (`PRODUCT_BUCKET`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
  `R2_SECRET_ACCESS_KEY`): product PDFs, streamed through the app only. SigV4 is
  implemented in `shop/storage.ts` for PUT, GET and HEAD.
- **Local alternative**: `PRODUCT_STORE=local` / `IMAGE_STORE=local` with
  `PRODUCT_STORE_DIR` / `IMAGE_STORE_DIR` for dev, tests and e2e.
