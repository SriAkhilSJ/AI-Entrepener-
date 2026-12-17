# Technology Stack — AI Founder

Versions are the ranges declared in `package.json`; `package-lock.json` pins the
resolved versions (not re-read here).

## Runtime and language

| Item | Value | Evidence |
|---|---|---|
| Runtime | Node.js ≥ 22 | `package.json` `engines.node` |
| Language | TypeScript 5.9 (`^5.9.3`), strict | `devDependencies`, `tsconfig.json` |
| Module system | ESM (`"type": "module"`) | `package.json` |
| Type strictness | `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `isolatedModules` | `tsconfig.json` |
| Target / lib | ES2022, DOM + DOM.Iterable | `tsconfig.json` |
| Path alias | `@/*` → `./src/*` | `tsconfig.json`, `vitest.config.ts` |

## Application framework

| Item | Version | Role |
|---|---|---|
| `next` | `^15.5.7` | App Router, server components, route handlers, edge middleware |
| `react` / `react-dom` | `^19.2.0` | Rendering; server components by default, ten client components |
| `next/font` | — | Not used; the design uses system fonts |
| `next/image` | — | Not used for post images; `images.remotePatterns` is configured for R2 hosts |

`next.config.mjs`: `reactStrictMode`, `distDir` overridable via `NEXT_DIST_DIR`
(second e2e install), `serverExternalPackages: ['pg', '@electric-sql/pglite',
'@node-rs/argon2']`, `NEXT_TELEMETRY_DISABLED=1`, remote image hosts
`**.r2.cloudflarestorage.com` and `**.r2.dev`.

## Data

| Item | Version | Role |
|---|---|---|
| `drizzle-orm` | `^0.44.7` | Query builder and schema; `pg-core`, `node-postgres`, `pglite` drivers |
| `drizzle-kit` | `^0.31.6` | Migration generation into `drizzle/` |
| `pg` | `^8.16.3` | Production Postgres pool (`max: 4`) |
| `@electric-sql/pglite` | `^0.3.13` | In-process Postgres (WASM) for tests and e2e; dynamically imported |
| Postgres features used | Enums, `jsonb`, `uuid`, partial unique indexes, check constraints, `pg_advisory_xact_lock`, `ON CONFLICT DO NOTHING` | `src/db/schema.ts`, `queue/decide.ts` |
| Extensions | None | "Nothing here uses an extension, a generated column or a feature the two do not share" |

Migrations: `drizzle/0000_init.sql` … `0006_shop_orphan_apply.sql` plus
`meta/_journal.json` and snapshots. PGlite applies them by concatenation in
filename order (`db/client.ts:migrationSql`).

## Validation and security

| Item | Version | Role |
|---|---|---|
| `zod` | `^3.25.76` | Every boundary payload, model answer shapes, webhook entities, platform answers |
| `@node-rs/argon2` | `^2.2.2` | argon2id password hashing (m=65536, t=3, p=1, dkLen=32); native prebuilt binaries |
| `@noble/hashes` | `^1.8.0` | Declared dependency; **no import found in `src/` or `tests/`** |
| Node `crypto` | built-in | HMAC-SHA256 (sessions, webhooks), AES-256-GCM (Instagram token), SHA-256 (delivery/link hashes, reach event ids), `randomBytes`, `timingSafeEqual` |
| WebCrypto | built-in | Session HMAC in middleware and routes (no Node built-in, so the same code runs at the edge) |

No authentication, ORM-alternative, crypto-wrapper, payment or storage SDK is
installed: sessions, SigV4, the JPEG encoder and the PDF writer are implemented
in-repo.

## Testing and quality

| Item | Version | Role |
|---|---|---|
| `vitest` | `^3.2.4` | 71 suite files, node environment, one fork, 30 s test timeout |
| `@vitest/coverage-v8` | `^3.2.4` | Coverage with thresholds lines 80, statements 80, functions 80, branches 75 |
| `@playwright/test` | `^1.56.1` | 10 e2e specs, one worker, two dev servers (3100 seeded, 3101 empty) |
| `axe-core` | `^4.11.0` | Accessibility scan injected in e2e specs (`require.resolve('axe-core/axe.min.js')`) |
| `eslint` | `^9.39.1` | Flat config |
| `eslint-config-next` | `^15.5.7` | `next/core-web-vitals` + `next/typescript`, plus `no-console` (allow info/warn/error), `react/no-danger`, `react/no-danger-with-html` |
| `@types/node`, `@types/pg`, `@types/react`, `@types/react-dom` | `^22.20.0`, `^8.15.5`, `^19.2.2`, `^19.2.2` | Types |

## Tooling and CI

| Item | Configuration |
|---|---|
| npm scripts | `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `test:unit`, `test:coverage`, `test:e2e`, `test:shop:no-live`, `db:generate`, `db:migrate`, `ci` |
| `npm run ci` | `typecheck → lint → test:shop:no-live → test:coverage → build → test:e2e` |
| GitHub Actions | `.github/workflows/ci.yml`, one job, `ubuntu-latest`, 30 min timeout, Node 22 + npm cache, Playwright chromium install, an explicit step refusing `RAZORPAY_LIVE` or any `RAZORPAY_*` secret, then `npm run ci` |
| Drizzle | `drizzle.config.ts`, dialect `postgresql`, `strict: true`, output `./drizzle` |

## External services

| Service | Use | Live guard |
|---|---|---|
| Instagram Graph API (`graph.facebook.com/v21.0` or `graph.instagram.com`) | Publish posts/replies, read comments and insights | `INSTAGRAM_LIVE=1` |
| OpenAI-compatible model provider (`MODEL_ENDPOINT`) | One chat-completions call per run | `MODEL_LIVE=1` for known hosts |
| Razorpay (`api.razorpay.com`) | Payment links, payment listing | `RAZORPAY_LIVE=1` |
| Cloudflare R2 | Public post images; private product PDFs | Host allowlist on image URLs |
| Any cron/worker that can POST | `/api/tick` | `TICK_SECRET` |

## Front-end delivery

- CSS: one plain stylesheet, `src/ui/tokens.css` (custom properties, no framework,
  no CSS-in-JS).
- No font downloads, no icon package, no analytics, no third-party script on any
  page (including the buyer's page).
- Accessibility: semantic `section` + `aria-labelledby` blocks, `role="status"`
  banners, live regions for run answers, 44 px tap targets, axe scans in e2e.

## Hosting assumptions encoded in code

- Free-tier friendly: no Docker, no Redis, no queue service, no native build for
  image/PDF generation.
- Ephemeral disk is assumed: image and product stores default to R2 in production
  and only fall back to a local directory when the environment is not production
  (`imageStoreFromEnv`, `productStoreFromEnv`).
- One Postgres connection string (`DATABASE_URL`) to Neon or Supabase free tier.
