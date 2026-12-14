# Build Instructions — the whole project

The one deployable, built and run from the workspace root.

## Prerequisites

| Thing | Version | Why |
|---|---|---|
| Node | 24+ | the app, the tests, `fetch` in the standard library |
| npm | 11+ | lockfile format |
| A Postgres URL | Neon or Supabase free tier | production only; tests use an in-process database |

## Build

```
npm ci
npm run build
```

`npm run build` compiles the whole app in about 10 seconds and produces 26 routes. It does not need a database: every page is dynamic and every query runs at request time.

## Run

```
npm run dev        # http://localhost:3000
npm start          # a production build, after npm run build
```

Local runs need a `.env.local` copied from `.env.example`. With `DATABASE_DRIVER=pglite` and `SEED_ON_BOOT=1` it runs with no database service at all — that is the fastest way to see it work.

## Test

```
npm run ci
```

One command: type check → lint → the shop's no-live guard → 833 tests with coverage → production build → 57 browser tests. This is the authorised verification command, and it is what every unit checkpoint ran.

## Deploy

| Step | Command / place |
|---|---|
| push | `git push origin main` |
| CI | `.github/workflows/ci.yml` — refuses to run if any live key is set |
| host | Render free web service, `npm run build` then `npm start` |
| migrations | `npm run db:migrate` once, with `DATABASE_URL` set |
| clock | a Cloudflare Worker cron, every 5 minutes, calling `/api/tick` with `X-Tick-Token` |
| backup | the nightly `pg_dump` job |

## What must be true before the first real use

1. `.env.local` (or the host's environment) carries every required variable — the app refuses to start without `SESSION_SECRET`, `TICK_SECRET`, `APP_ORIGIN`.
2. The Instagram token is pasted in `/connection`, never in an environment file.
3. `INSTAGRAM_LIVE` and `RAZORPAY_LIVE` stay unset until you deliberately want real posts and real money. Without them, the app refuses both — and says so in one sentence.
