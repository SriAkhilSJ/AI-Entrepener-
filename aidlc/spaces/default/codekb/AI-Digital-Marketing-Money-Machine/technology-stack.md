# Technology Stack — AI Founder

Versions are the ranges declared in `package.json`; resolved versions come from
`package-lock.json` (lockfile v3, single root package). Read-only scan; nothing
was built or run.

## Runtime and language

| Item | Value | Evidence |
|---|---|---|
| Runtime | Node.js ≥ 22 | `package.json` `engines.node` |
| Language | TypeScript 5.9 (`^5.9.3`, resolved 5.9.3), strict | `package.json`, `tsconfig.json` |
| Module system | ESM (`"type": "module"`) | `package.json` |
| Type strictness | `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`, `isolatedModules`, `noEmit` | `tsconfig.json` |
| Target / lib | ES2022, DOM, DOM.Iterable | `tsconfig.json` |
| Path alias | `@/*` → `./src/*` | `tsconfig.json`, `vitest.config.ts` |
| JSX | `preserve` for Next; `esbuild.jsx = automatic` for Vitest | `tsconfig.json`, `vitest.config.ts` |

## Application framework

| Item | Declared | Resolved | Role |
|---|---|---|---|
| `next` | `^15.5.7` | 15.5.29 | App Router, server components, route handlers, edge middleware |
| `react` / `react-dom` | `^19.2.0` | 19.3.1 | UI runtime (server components by default; client islands/components) |

`next.config.mjs`: `reactStrictMode: true`; `distDir` from `NEXT_DIST_DIR ?? '.next'`
(second/third e2e dev servers); `serverExternalPackages: ['pg',
'@electric-sql/pglite', '@node-rs/argon2']`; `NEXT_TELEMETRY_DISABLED=1` via
`env`; remote image patterns for `**.r2.cloudflarestorage.com` and `**.r2.dev`.
No `next/image` or `next/font` usage observed; design uses CSS/system fonts.

## Data

| Item | Declared | Resolved | Role |
|---|---|---|---|
| `drizzle-orm` | `^0.44.7` | 0.44.7 | Typed schema/query/transactions; `pg-core`, `node-postgres`, `pglite` drivers |
| `drizzle-kit` | `^0.31.6` | 0.31.11 | Migration generator (`drizzle.config.ts`, dialect postgresql, strict, out `./drizzle`) |
| `pg` | `^8.16.3` | 8.23.1 | Production Postgres pool (`max: 4`, `statement_timeout: 5_000`) |
| `@electric-sql/pglite` | `^0.3.13` | 0.3.16 | In-process Postgres (WASM) for tests/e2e; dynamically imported; applies `drizzle/*.sql` |
| Postgres features | — | — | Enums, `jsonb`, uuid, checks, unique & partial unique indexes, `FOR UPDATE SKIP LOCKED`, conditional updates, triggers, `pg_advisory_xact_lock`, `ON CONFLICT DO NOTHING` |
| Extensions | — | — | None required |

Schema/migrations: two schema families — legacy `src/db/schema.ts` (34 tables,
27 enums) and newer `src/foundation/db/{schema,u2-schema,u3-schema,u4-schema,u5-schema,u6-schema,u7-schema}.ts`
(64 tables, 60 enums). `drizzle/` holds 15 SQL files
`0000_init` … `0013_u2_operation_confirmation` (including
`0001_u1_foundation.sql` and `0001_voice.sql`), `meta/_journal.json` with 15
entries, and snapshots only through `0006_snapshot.json`. PGlite concatenates
all `*.sql` sorted by filename; production applies via `drizzle-kit migrate`.

## Validation, security and media

| Item | Declared | Resolved | Role |
|---|---|---|---|
| `zod` | `^3.25.76` | 3.25.76 | Boundary validation, provider responses, model answers, webhook payloads |
| `@node-rs/argon2` | `^2.2.2` | 2.2.2 | argon2id password hashing (m=65536,t=3,p=1) |
| `@noble/hashes` | `^1.8.0` | 1.8.2 | Declared but **no import found** in `src/` (dead dependency) |
| `h264-mp4-encoder` | `^1.0.12` | 1.0.12 | WASM H.264/AVC MP4 encoder for content reels (1080×1920, 24 fps) |
| Node `crypto` | built-in | — | HMAC-SHA256 (sessions, webhooks, tokens), AES-256-GCM (secrets, snapshots, legacy Instagram token), SHA-256 hashes/checksums, `randomBytes`, `timingSafeEqual` |
| WebCrypto | built-in | — | Cookie HMAC verification in edge middleware and routes |
| Node `zlib` / `fs` / `stream` / `dns` | built-in | — | PNG encoding, gzip snapshots, local stores/streams, legacy SSRF DNS checks |

No auth library, payment SDK, S3 SDK, PDF library, image library, CSS
framework, telemetry package or paid service SDK is installed; SigV4/encryption,
JPEG/PNG/MP4/PDF generation, session signing, HMAC verification and Supabase
Storage REST calls are implemented in-repo. Live calls require explicit
`INSTAGRAM_LIVE` / `MODEL_LIVE` / `RAZORPAY_LIVE` flags plus keys; tests inject
stubs/runtime seams.

## Testing and quality

| Item | Declared | Resolved | Role |
|---|---|---|---|
| `vitest` | `^3.2.4` | 3.2.7 | Node environment, one fork, 30 s test timeout, `tests/**/*.test.ts`, setup `tests/setup.ts` |
| `@vitest/coverage-v8` | `^3.2.4` | 3.2.7 | Coverage thresholds lines 80 / statements 80 / functions 80 / branches 75; reporter text/text-summary/json-summary to `./coverage` |
| `@playwright/test` | `^1.56.1` | 1.65.2 | Three browser projects (chromium, empty-install, console); three dev servers on ports 3100/3101/3102; one worker; `tests/e2e` |
| `axe-core` | `^4.11.0` | 4.14.1 | Accessibility scans in e2e specs |
| `eslint` | `^9.39.1` | 9.39.5 | Flat config `eslint.config.mjs` |
| `eslint-config-next` | `^15.5.7` | 15.5.29 | `next/core-web-vitals` + `next/typescript`; plus `no-console` (allow info/warn/error), `react/no-danger`, `react/no-danger-with-html` |
| `typescript` | `^5.9.3` | 5.9.3 | `tsc --noEmit` |
| `@types/node`, `@types/pg`, `@types/react`, `@types/react-dom` | `^22.20.0`, `^8.15.5`, `^19.2.2`, `^19.2.2` | — | Types |

No formatter (Prettier/Biome) configured. Coverage denominator excludes
`src/app/**/page.tsx`, `src/app/**/layout.tsx`, `src/app/**/*.tsx`,
`src/middleware.ts`, `src/ui/**`, `src/db/seed.ts`, `*.d.ts`.

## Tooling and CI

| Item | Configuration |
|---|---|
| npm scripts | `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `test:unit` (legacy subset), `test:face`, `test:shop`, `test:shop:no-live`, `test:coverage`, `test:e2e` (14 specs, omits `first-paint.spec.ts`), `test:perf:console`, `db:generate`, `db:migrate`, `ops`, `ci` |
| `npm run ci` | `typecheck → lint → test:shop:no-live → test:coverage → build → node scripts/console-budget.mjs → test:e2e → test:perf:console` |
| CI workflow | `.github/workflows/ci.yml` — on push `main`, PR, manual; `ubuntu-latest`, 30 min timeout; Node 22 + npm cache; `npm ci`; Playwright chromium; refuses live flags (`RAZORPAY_LIVE`, `INSTAGRAM_LIVE`, `MODEL_LIVE`) and provider credential env names; `npm run test:shop:no-live`; `npm run ci`; uploads `coverage/coverage-summary.json` + `test-results/` (7 days) |
| Backup workflow | `.github/workflows/ops-backup.yml` — two cron entries (20:30 and 22:30 UTC): daily encrypted backup (02:00 IST) + Sunday weekly artifact; missed-backup watcher (04:00 IST) checks artifact and opens/updates deduped GitHub issue; retention daily 7 days/weekly 30 days |
| Drill workflow | `.github/workflows/ops-drill.yml` — Sunday 21:30 UTC + `workflow_dispatch`; downloads `backup-*` artifacts; isolated restore drill (schedule runs only first IST Monday days 1–7); refuses production targets; GitHub issue alerts |
| Lint config | `eslint.config.mjs` ignores `.next`, `node_modules`, `coverage`, `drizzle`, playwright/test-results, `next-env.d.ts`, AI-DLC trees, `demo/`; waives `no-console` for `src/shared/logger.ts` and `scripts/**/*.mjs`; relaxes explicit-any/non-null for tests |
| Playwright config | `playwright.config.ts` — `testDir ./tests/e2e`, workers 1, retries 0, 60 s timeout; `SHARED_ENV` uses PGlite, test secrets, live flags `0`, fresh data dir; three servers (`SEED_ON_BOOT=1`, console fixture, `SEED_EMPTY_INSTALL=1`) with separate `NEXT_DIST_DIR` |

## External services

| Service | Use | Guard / configuration |
|---|---|---|
| Instagram / Meta Graph API | Legacy publisher/read; newer U5 publish, comment/insight reads, DM send, webhook intake | `INSTAGRAM_LIVE=1`; token sealed in U1 secret store or legacy AES-GCM/`TOKEN_ENCRYPTION_KEY`; HMAC webhook `X-Hub-Signature-256` with app secret |
| Model providers | Legacy mind one chat-completions call (`MODEL_API_KEY`, `MODEL_ENDPOINT`, `MODEL_ID`, `MODEL_LIVE`, `SOURCE_ALLOWLIST`); newer U2 ProviderHub clients for OpenAI, OpenRouter and generic configured endpoints with capability timeouts and cost ceiling | Live-host refusal unless `MODEL_LIVE=1`; key only in Authorization header; no redirect; reserve before call |
| Razorpay | Legacy payment links + webhook; newer U6 payment links (`POST /payment_links`), refunds with idempotency, refund lookup/reconcile; payment webhooks | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_LIVE=1`; raw-body HMAC |
| Cloudflare R2 / local stores / Supabase Storage | Legacy public images and private PDFs (R2 or local directories via env); newer U2 MediaStore memory adapter (tests) and Supabase Storage REST adapter (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_MEDIA_BUCKET`) | Host allowlist / private bucket; delivery tokens HMAC-signed; local dirs only dev/tests |
| Scheduler / cron | POSTs `/api/tick` and dedicated ticks | Constant-time `X-Tick-Token === TICK_SECRET` |
| GitHub Actions artifacts + issues | U9 encrypted backups, restore drill artifacts, deduped `ops-alert` issues | Private repo artifact store, built-in `GITHUB_TOKEN`, retention/quota math in code/runbook |
| External free uptime monitor | Polls `/api/health` and `/api/ready` | Owner-configured (UptimeRobot/cron-job.org per runbook); writes no audit rows |
| Postgres (Neon/Supabase free tier) | Production database | `DATABASE_URL`; PGlite for tests/e2e |

## Front-end delivery

- Plain CSS custom properties (`src/ui/tokens.css`, `src/app/console/console.css`), no CSS framework, no CSS-in-JS, no font downloads, no analytics or third-party scripts.
- Server components by default; client components only where interaction is required; console uses `components/console/primitives.tsx` + `screens.tsx` + `islands.tsx` and HTML budget/timing gates.
- Accessibility: semantic sections + labels, status banners, live regions, 44 px tap targets, skip link classes, focus-trapped console drawer (`shell.tsx`), axe scans in Playwright.

## Hosting assumptions encoded in code/docs

- Free-tier friendly: Node 22, one Postgres connection string, no Docker/Redis/queue service required; production v1 pinned to Render free web service with free keep-alive ping (Vercel Hobby previews only per U6 docs), 30-min CI timeout, GitHub Free artifact quotas (≤12 snapshots, ≤480 MB per `docs/ops-runbook.md`).
- Ephemeral disk assumed: stores default to remote/private buckets in production; local directories only for dev/tests.
- `NEXT_TELEMETRY_DISABLED=1` in config/CI.
