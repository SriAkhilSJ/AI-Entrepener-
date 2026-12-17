# Dependencies — AI Founder

## External runtime dependencies

| Package | Declared | Imported where | Why it is there |
|---|---|---|---|
| `next` | `^15.5.7` | `src/app/**`, `src/middleware.ts` | The whole delivery surface: routing, server components, route handlers, edge middleware |
| `react` | `^19.2.0` | server and client components | UI runtime |
| `react-dom` | `^19.2.0` | Next's renderer (no direct import) | DOM rendering |
| `drizzle-orm` | `^0.44.7` | `src/db/*`, `src/foundation/**` | Typed schema, queries, transactions, migrations metadata |
| `pg` | `^8.16.3` | `src/db/client.ts` | Production Postgres pool |
| `@electric-sql/pglite` | `^0.3.13` | `src/db/client.ts` (dynamic), `tests/setup.ts` | In-process Postgres so tests and e2e need no service |
| `zod` | `^3.25.76` | `src/shared/schemas.ts`, `src/foundation/**` | Validation at every boundary and for every external payload |
| `@node-rs/argon2` | `^2.2.2` | `src/foundation/auth/password.ts` | argon2id hashing/verification; replaced a pure-JS implementation that took 8.8 s per verify |
| `@noble/hashes` | `^1.8.0` | **nowhere** | Declared but never imported — dead dependency |

## External dev dependencies

`typescript`, `vitest`, `@vitest/coverage-v8`, `@playwright/test`, `axe-core`,
`eslint`, `eslint-config-next`, `drizzle-kit`, `@types/node`, `@types/pg`,
`@types/react`, `@types/react-dom`.

## External services (no SDK; called over `fetch`)

| Service | Protocol | Guard |
|---|---|---|
| Instagram Graph API | HTTPS JSON + form posts, Bearer token header | `INSTAGRAM_LIVE=1`, no redirects, 20 s/3 s timeouts, token-in-URL refusal |
| OpenAI-compatible model provider | HTTPS JSON, Bearer key | `MODEL_LIVE=1` for known hosts, 45 s, no redirects, no body logging |
| Razorpay | HTTPS JSON + Basic auth | `RAZORPAY_LIVE=1`, 10 s, no redirects, no refund call |
| Cloudflare R2 | HTTPS with hand-signed SigV4 (PUT/GET/HEAD) | Private bucket, opaque names, host allowlist |
| Scheduler | HTTPS POST to `/api/tick` | `X-Tick-Token` constant-time compare |

No auth library, payment SDK, S3 SDK, image library, PDF library, logger, queue,
cache or telemetry package is installed.

## Environment variables

| Variable | Read by | Required? |
|---|---|---|
| `DATABASE_URL` | `db/client.ts` (pg), `drizzle.config.ts` | Yes in production |
| `DATABASE_DRIVER` | `db/client.ts` (`postgres` default, `pglite`) | Optional |
| `PGLITE_DATA_DIR` | `db/client.ts` | Optional |
| `SEED_ON_BOOT`, `SEED_EMPTY_INSTALL` | `db/client.ts`, `db/seed.ts` | Optional (never in production) |
| `SESSION_SECRET` | `auth/session.ts`, `auth/request.ts`, middleware, pages | Yes |
| `TICK_SECRET` | `api/tick/route.ts` | Yes |
| `APP_ORIGIN` | `auth/request.ts`, middleware, `shop/links.ts`, checkout | Yes |
| `TOKEN_ENCRYPTION_KEY` | `shared/env.ts`, `voice/publish.ts`, `voice/platform/credentials.ts`, tick | Yes in production (tick refuses to run without it) |
| `INSTAGRAM_GRAPH_BASE_URL` | `voice/platform/client.ts` | Optional |
| `INSTAGRAM_LIVE` | `voice/platform/client.ts` | `1` to allow a live call |
| `INSTAGRAM_CLIENT_ID`, `INSTAGRAM_CLIENT_SECRET`, `INSTAGRAM_TOKEN_ENCRYPTION_KEY` | `.env.example` only — **not read anywhere** | Unused |
| `R2_PUBLIC_BASE_URL` | `voice/publish.ts`, `shared/env.ts` | Yes for publishing with images |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BUCKET` | `shop/storage.ts`, `mind/image.ts` | Yes in production |
| `IMAGE_STORE`, `IMAGE_STORE_DIR` | `mind/image.ts` | Optional |
| `PRODUCT_BUCKET` | `shared/env.ts`, `shop/storage.ts` | Yes in production |
| `PRODUCT_STORE`, `PRODUCT_STORE_DIR` | `shop/storage.ts` | Optional |
| `MODEL_API_KEY`, `MODEL_ENDPOINT`, `MODEL_ID` | `shared/env.ts`, `mind/run.ts` | Optional — a missing key is one sentence, not a boot failure |
| `MODEL_LIVE` | `mind/model/client.ts` | `1` to allow a live call |
| `SOURCE_ALLOWLIST` | `mind/registration.ts`, `mind/drafts.ts` | Optional (defaults to economictimes.indiatimes.com, thehindu.com, rbi.org.in) |
| `MODEL_BASE_URL`, `MODEL_NAME`, `MODEL_KEY` | `.env.example` only — **not read anywhere** | Legacy/unused |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | `shared/env.ts`, `shop/provider/razorpay.ts` | Optional — one sentence at checkout |
| `RAZORPAY_WEBHOOK_SECRET` | `shared/env.ts`, both webhook routes | Required for webhooks to verify |
| `RAZORPAY_LIVE` | `shared/env.ts`, `shop/provider/razorpay.ts` | `1` to allow a live call |
| `PAYMENT_PROVIDER`, `PAYMENT_KEY`, `PAYMENT_WEBHOOK_SECRET` | `.env.example` only — **not read anywhere** | Legacy/unused |
| `OWNER_EMAIL` | `.env.example` only — **not read anywhere** | See the gap in `code-quality-assessment.md` |
| `NEXT_DIST_DIR` | `next.config.mjs`, `playwright.config.ts` | Optional (e2e only) |
| `NEXT_TELEMETRY_DISABLED` | `next.config.mjs` | Set to `1` |
| `npm_package_version` | `api/health/route.ts` | Set by npm |

## Internal cross-module dependencies

Adjacency list (runtime imports; type-only imports are marked `type`):

```
shared/*                     -> zod, node:process
db/client                    -> drizzle-orm/{node-postgres,pglite,pg-core}, pg, db/schema, shared/env, node:fs
db/schema                    -> drizzle-orm/pg-core, shared/schemas (types)
db/seed                      -> db/schema, auth/password, shop/pdf, shared/env

auth/guard                   -> db/schema (type), shared/{errors,result}
auth/session                 -> db/client (type), db/schema, shared/result
auth/request                 -> db/client (type), db/schema (type), shared/*, auth/session
auth/password                -> @node-rs/argon2
auth/rate-limit              -> db/client (type), db/schema, shared/*

workspace/settings           -> db/client (type), db/schema, shared/*, auth/guard

queue/states                 -> db/schema (types)
queue/transitions            -> db/schema (types), queue/states (types)
queue/decide                 -> db/client, db/schema, shared/*, auth/guard, chronicle/append,
                                rules/check, queue/{take,transitions,sweep,states}
queue/take                   -> db/client, db/schema, shared/*, queue/transitions
queue/sweep                  -> db/client (type), db/schema, chronicle/append, shared/result, queue/take
queue/readiness              -> db/client (type), db/schema, shared/{result,schemas (type)}
queue/suggestion             -> db/client, db/schema, shared/result

rules/rules                  -> shared/schemas (type)
rules/check                  -> db/client (type), db/schema, shared/*, chronicle/append, rules/rules

facts/write                  -> zod, db/client (type), db/schema, shared/result
facts/read                   -> db/client, db/schema, shared/result
facts/fold                   -> db/client, db/schema, shared/result

chronicle/append             -> db/client (type), db/schema, shared/result

clock/registry               -> shared/result
clock/tick                   -> db/client, shared/*, chronicle/append, rules/check,
                                queue/{readiness,sweep,take}, workspace/settings, clock/{pending,registry}
clock/pending                -> db/client (type), db/schema, shared/*, clock/registry

voice/connection             -> db/schema (types), shared/*, chronicle/append, voice/platform/credentials, voice/store
voice/publish                -> db/client (type), db/schema, shared/*, chronicle/append, queue/{take,sweep},
                                clock/registry, voice/connection, voice/platform/client, voice/read, voice/store
voice/read                   -> db/client (type), db/schema, shared/*, chronicle/append, facts/write,
                                clock/registry, voice/connection, voice/publish (type only), voice/store
voice/store                  -> db/client (type), db/schema, shared/result
voice/platform/client        -> zod, shared/{result,env via credentials}, voice/platform/{shapes,credentials}
voice/platform/credentials   -> node:crypto, shared/{env,result}
voice/registration           -> db/client, clock/registry, voice/{publish,read}

mind/run                     -> db/client (type), db/schema, shared/*, mind/model/client, mind/model/prompt,
                                mind/model/shapes, mind/angle, mind/drafts, mind/image, mind/store, mind/weekly,
                                chronicle/append, facts/{read,fold}, workspace/settings, clock/registry
mind/drafts                  -> node:dns, db/client (type), shared/*, rules/check, queue/decide, mind/model/shapes
mind/angle                   -> db/schema (type), mind/drafts (type)
mind/playbook                -> db/client, db/schema, mind/store
mind/weekly                  -> db/client, db/schema, shared/result, chronicle/append, facts/read,
                                mind/{stopLoss,playbook,store}, queue/decide (dynamic import inside the function)
mind/stopLoss                -> db/client, shared/result, chronicle/append, workspace/settings, mind/store
mind/store                   -> db/client (type), db/schema, shared/result
mind/image                   -> node:crypto, node:fs/promises, node:path, shared/result
mind/model/*                 -> zod, shared/result, shared/env
mind/registration            -> db/client, shared/env, clock/registry, mind/{run,drafts,image}

shop/manufacture             -> node:crypto, db/client (type), db/schema, chronicle/append, rules/check,
                                queue/{sweep,take}, shared/*, shop/{storage,pdf,links,store}
shop/delivery                -> node:crypto, db/client, db/schema, facts/write, chronicle/append,
                                shared/*, shop/{storage,store}
shop/checkout                -> node:crypto, db/client (type), shared/result, shop/{links,store,provider/razorpay}
shop/webhooks                -> zod, db/client (type), db/schema, chronicle/append, shared/*,
                                shop/{delivery,store,links,storage,manufacture,provider/signature,provider/razorpay},
                                facts/write
shop/links                   -> node:crypto, db/client (type), facts/write, shared/*, shop/store
shop/storage                 -> node:crypto, node:fs, node:fs/promises, node:path, node:stream, shared/*
shop/provider/razorpay       -> zod, shared/{result,env}
shop/provider/signature      -> node:crypto
shop/store                   -> db/client (type), db/schema, shared/result
shop/registration            -> db/client, shared/result, clock/registry, shop/{manufacture,storage}

face/dashboard               -> db/client (type), db/schema, chronicle/append, facts/fold, workspace/settings,
                                shared/result, face/format
face/format                  -> nothing (pure)
face/export                  -> drizzle-orm, db/client (type), db/schema, facts/fold

middleware                   -> next/server, auth/session
app/**                       -> all foundation components, db, shared, ui, next/*, react
ui/**                        -> react
```

### Cycles and near-cycles

- `voice/publish` → `voice/read` (runtime) and `voice/read` → `voice/publish`
  (**type-only**). Erased at compile time, so no runtime cycle; the pair is
  deliberately co-dependent because the read pass reconciles the publish pass's
  rows and the publish pass reconciles before sending.
- `queue/decide` → `queue/take` → `queue/transitions` → `queue/states` is a
  one-way chain; `queue/sweep` → `queue/take` adds no cycle because `take` never
  imports `sweep`.
- `facts/fold` is imported by `mind/run`, `mind/weekly`, `face/dashboard`,
  `face/export` and `app/sales/page.tsx` — the single widest fan-in, which is
  intentional (one total, one place).
- `mind/weekly` loads `queue/decide` with `await import(...)` inside
  `produceWeeklyAnalysis` even though no static cycle exists; the effect is that
  module load order does not pull the queue in when `weekly.ts` is imported by a
  page.

### Layering rules the code keeps (and where they are only conventions)

| Rule | Enforced by |
|---|---|
| The queue is the only writer of a queue item's state | Documented in README and module headers; no lint or DB-level guard |
| The clock calls registered handlers, never a unit | `clock/registry.ts`; unit tests register stubs |
| No screen computes its own total | `face/dashboard.ts`, `app/sales/page.tsx` read u1's fold; code review only |
| A handler holds no owner session | The branded `OwnerSession` type and `assertOwner` |
| u2 owns `publication`, u4 owns `delivery`, u1 owns `queue_item` | Header comments and unit-scoped tests; no permission boundary |
