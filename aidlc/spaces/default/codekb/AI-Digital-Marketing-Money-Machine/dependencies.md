# Dependencies — AI Founder

## External runtime dependencies

| Package | Declared | Resolved | Imported where | Why it is there |
|---|---|---|---|---|
| `next` | `^15.5.7` | 15.5.29 | `src/app/**`, `src/middleware.ts` | App Router pages, route handlers, server components, edge middleware |
| `react` | `^19.2.0` | 19.3.1 | server/client components (`src/app/**`, `src/components/console/**`, `src/ui/**`) | UI runtime |
| `react-dom` | `^19.2.0` | 19.3.1 | Next renderer (no direct import observed) | DOM rendering |
| `drizzle-orm` | `^0.44.7` | 0.44.7 | `src/db/*`, `src/foundation/**` | Typed schema, queries, transactions, migrations |
| `pg` | `^8.16.3` | 8.23.1 | `src/db/client.ts` | Production Postgres pool (`max:4`, `statement_timeout:5s`) |
| `@electric-sql/pglite` | `^0.3.13` | 0.3.16 | `src/db/client.ts` (dynamic), `tests/setup.ts`, ops scripts | In-process Postgres for tests/e2e/restore drill; no external service |
| `zod` | `^3.25.76` | 3.25.76 | `src/shared/schemas.ts`, `src/foundation/**`, routes | Validation at every boundary, model/provider/webhook payloads |
| `@node-rs/argon2` | `^2.2.2` | 2.2.2 | `src/foundation/auth/password.ts` | argon2id hashing/verification (native prebuilt binaries) |
| `@noble/hashes` | `^1.8.0` | 1.8.2 | **none found in `src/`** | Declared but unused (dead dependency) |
| `h264-mp4-encoder` | `^1.0.12` | 1.0.12 | `src/foundation/content/renderer.ts` | WASM H.264/AVC MP4 encoding for reel rendering |

## External dev dependencies

| Package | Declared | Resolved | Role |
|---|---|---|---|
| `typescript` | `^5.9.3` | 5.9.3 | Type checking (`tsc --noEmit`) |
| `vitest` | `^3.2.4` | 3.2.7 | Unit/integration suite (node env, one fork) |
| `@vitest/coverage-v8` | `^3.2.4` | 3.2.7 | Coverage thresholds lines/statements/functions 80, branches 75 |
| `@playwright/test` | `^1.56.1` | 1.65.2 | Browser e2e suite (3 projects/servers) |
| `axe-core` | `^4.11.0` | 4.14.1 | Accessibility scans in e2e |
| `eslint` | `^9.39.1` | 9.39.5 | Linting (flat config) |
| `eslint-config-next` | `^15.5.7` | 15.5.29 | Next + TS rules |
| `drizzle-kit` | `^0.31.6` | 0.31.11 | Migration generation |
| `@types/node`, `@types/pg`, `@types/react`, `@types/react-dom` | `^22.20.0`, `^8.15.5`, `^19.2.2`, `^19.2.2` | — | Types |

No auth library, payment SDK, object-storage SDK, image/PDF library, CSS
framework, queue, cache, logger package or telemetry package is installed; those
concerns are implemented in-repo or called over `fetch`/Node built-ins.

## External services (no vendor SDK; over `fetch`/HTTP)

| Service | Protocol / integration | Guard / env |
|---|---|---|
| Instagram / Meta Graph API | HTTPS JSON/form; bearer token in `Authorization` header | `INSTAGRAM_LIVE=1`; no redirects; token sealed (u1 secret store or legacy AES-GCM); webhook HMAC `X-Hub-Signature-256` |
| Model providers (legacy mind + U2 ProviderHub) | HTTPS JSON chat-completions / provider endpoints; OpenAI, OpenRouter and generic typed clients via ProviderHub | `MODEL_LIVE=1` for known hosts; 45 s/ edge timeouts; no redirects; key never in URL/body/log; reservation before call |
| Razorpay | HTTPS payment links, refunds with `X-Refund-Idempotency`, refund/refund-list reads; signed webhooks | `RAZORPAY_LIVE=1`; `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET`/`RAZORPAY_WEBHOOK_SECRET`; raw-body HMAC |
| Cloudflare R2 | Legacy public images (SigV4 PUT/GET/HEAD) and private product PDF bucket | Private bucket, opaque names, host allowlist; local stores for dev/tests |
| Supabase Storage | U2 MediaStorage REST adapter (`object` POST upsert, `authenticated` GET, delete) | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_MEDIA_BUCKET`; key in `apikey`/`Authorization` header; `redirect: 'manual'` |
| Scheduler / cron | POST to `/api/tick`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick` | `X-Tick-Token` constant-time vs `TICK_SECRET` |
| GitHub Actions + Issues | Backup artifacts, restore drill artifacts, deduped `ops-alert` issues | Built-in `GITHUB_TOKEN`; private repo artifacts; retention/quota arithmetic in `operations/storage.ts` and `scripts/ops-runtime.mjs` |
| External uptime monitor | Polls `/api/health`, `/api/ready` | Owner-configured free monitor (runbook), no audit writes |

## Environment variables (see `.env.example`)

Required / core:

`DATABASE_URL`, `DATABASE_DRIVER` (`postgres` default / `pglite`),
`PGLITE_DATA_DIR`, `SEED_ON_BOOT`, `SESSION_SECRET`, `TICK_SECRET`,
`APP_ORIGIN`, `DATA_KEY_V1` (+ optional `DATA_KEY_VERSION`), `TOKEN_ENCRYPTION_KEY`,
`NEXT_TELEMETRY_DISABLED`, `NEXT_DIST_DIR` (e2e),
`OWNER_EMAIL` (declared in `.env.example` but not read in `src/`).

Feature-specific (optional at boot, guard live calls):

- Model legacy: `MODEL_API_KEY`, `MODEL_ENDPOINT`, `MODEL_ID`, `MODEL_LIVE`, `SOURCE_ALLOWLIST`.
- Instagram: `INSTAGRAM_LIVE`; legacy token helpers read `TOKEN_ENCRYPTION_KEY` / legacy credentials helper env; `INSTAGRAM_CLIENT_ID`, `INSTAGRAM_CLIENT_SECRET`, `INSTAGRAM_TOKEN_ENCRYPTION_KEY` appear in `.env.example` only (not read in `src/`).
- Payments: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_LIVE`; legacy `PAYMENT_PROVIDER`, `PAYMENT_KEY`, `PAYMENT_WEBHOOK_SECRET` in `.env.example` only (not read in `src/`).
- Storage: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BUCKET`, `R2_PUBLIC_BASE_URL`, `PRODUCT_BUCKET`, `PRODUCT_STORE_DIR`, `IMAGE_STORE`, `IMAGE_STORE_DIR`; newer `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_MEDIA_BUCKET`.
- Legacy `.env.example` aliases also present but unread in `src/`: `MODEL_BASE_URL`, `MODEL_NAME`, `MODEL_KEY`.
- U9 operations env (not in `.env.example`, documented in runbook): `BACKUP_ENCRYPTION_KEY` (+ `_V<n>`, `BACKUP_ENCRYPTION_KEY_VERSION`), `OPS_ENVIRONMENT`, `OPS_ARTIFACT_DIR`, `PRODUCTION_DATABASE_URL`, `RESTORE_OWNER_TOKEN` / `RESTORE_OWNER_TOKEN_HASH`, `RESTORE_CONFIRM`, `TARGET_PGLITE_DATA_DIR` / `TARGET_DATABASE_URL`, `RESTORE_ALLOWED_TARGET_PREFIX`, `RESTORE_ALLOW_PRODUCTION`, `RESTORE_PRODUCTION_CONFIRM`, `CONSOLE_TIMING_FIXTURE`, `SEED_CONSOLE_FIXTURE`, `SEED_EMPTY_INSTALL`.
- Test/e2e-only overrides in `tests/setup.ts` and `playwright.config.ts` (fixed fixture secrets, PGlite data dirs).

## Internal cross-component dependencies

Component-level adjacency (runtime imports; see `component-inventory.md` for
paths):

```
shared                     -> zod, node:crypto
db                         -> drizzle-orm, pg, @electric-sql/pglite, shared, legacy auth/password, legacy shop/pdf
auth                       -> @node-rs/argon2, WebCrypto, db, shared, u1 session/store
workspace                  -> db, shared, auth/guard
queue                      -> db, shared, auth/guard, rules/check, chronicle/append
rules                      -> db, shared, chronicle/append
facts                      -> db, shared, zod
clock                      -> db, shared, chronicle/append, rules/check, queue/*, workspace
chronicle                  -> db, shared
voice                      -> db, shared, chronicle, facts, queue/{take,sweep}, clock/registry
mind                       -> db, shared, chronicle, facts, queue/decide, rules/check, workspace, clock/registry
shop                       -> db, shared, chronicle, facts, rules/check, queue/{sweep,take}, clock/registry, provider/razorpay
face                       -> db, shared, chronicle, facts/fold, workspace

u1-foundation              -> db (shared handle), shared, foundation/session, foundation/auth/session (cookie helpers), foundation/project, foundation/secret, foundation/connection, foundation/audit, foundation/db/tenancy
u2-runtime                 -> db, shared, u1-foundation (audit, secret, project, tenancy), provider clients, media/external storage
u3-brain                   -> u2-runtime (ProviderHub + job/media types), u1-foundation (audit, db tenancy, project), shared
u4-content                 -> u2-runtime (ProviderHub, jobs, MediaStore), u1-foundation (audit, tenancy), shared/contracts/v1, h264-mp4-encoder
u5-instagram               -> u4-content (approvalGate, reviewDesk/contentItems), u2-runtime (jobs, media, metricsPort), u1-foundation (audit, connection/secret, project, tenancy), shared/contracts/v1
u6-commerce                -> u4-content (approvalGate, reviewDesk), u2-runtime (media, jobs, metricsPort), u1-foundation (audit, project, tenancy), u7-learning (metricsVault in runtime? see readModels/tick imports), shared
u7-learning                -> u3-brain (decisionStore), u4-content (reviewDesk), u1-foundation (audit, project, tenancy, niche application), shared
u8-console                 -> u1..u7 read models/services, u2 ledger/provider operations, shared
u9-operations              -> shared client (pg/PGlite), u1-foundation audit, legacy chronicle heartbeat, u2 media/storage health, u1 media storage, GitHub Actions artifacts
app                        -> all legacy units + u1..u7 services + u2 jobs/provider + u8 route/component wiring, shared, ui
middleware                 -> next/server, auth/session cookie verify helpers (WebCrypto only)
scripts                    -> node built-ins; ops scripts mirror u9 operations modules; ops.mjs optionally pg/PGlite
```

Notable cross-generation imports and observations:

- Newer units import shared helpers from legacy/shared folders by design:
  `foundation/auth/request.ts` (JSON/origin/constant-time/response),
  `foundation/auth/session.ts` (cookie seal constants),
  `foundation/auth/password.ts` (login), `foundation/auth/rate-limit.ts`
  (rate-limit buckets), `src/db/client.ts` + `src/db/schema.ts` (single pool,
  tables/accounts), legacy `chronicle/append.ts` heartbeat (U9 readiness/health).
- U4 `approvalGate`/`reviewDesk` is the cross-unit approval hub: U5 uses it for
  publish/DM/comment authorizations, U6 for sell/refund/listing review, U7 for
  plan-change review; U6 console BFF calls `reviewDesk.authorizeRefund`.
- U2 `ProviderHub`/`Ledger`/`Jobs`/`MediaStore` are used by U3/U4/U5/U6 (and
  console providers/operations), making u2 a shared infrastructure layer.
- U6 imports U7 metrics (`createMetricsVaultPort` via runtime) and U8 console
  reads U6/U7 read models; no circular runtime imports across units were
  observed in component-level headers, but unit layering is enforced by
  convention/tests rather than package boundaries.
- Both generations share the same database handle and Postgres database while
  owning separate schema files (legacy 34 tables + u1/u2/u3/u4/u5/u6/u7 schema
  files 64 tables).
- Duplicated constants/patterns exist across generations (e.g., price ladders in
  legacy `mind/drafts.ts` and `shop/manufacture.ts`; IST offset redeclared in
  several modules; separate payment/webhook implementations
  `/api/webhook/*` legacy shop and `/api/webhooks/payment` U6).
