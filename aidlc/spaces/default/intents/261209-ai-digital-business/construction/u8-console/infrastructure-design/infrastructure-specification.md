# Infrastructure Specification — U8 Console

Derived from `nfr-design/performance-design.md`, `security-design.md`, `logical-components.md`, `functional-design/functional-spec.md`, `inception/domain-design/components.md` (Console) and `contract-design/contract-summary.md` (C14/C1/C9).

## Deployment

| Facet | Choice | Rationale |
|---|---|---|
| Compute model | Same single Next.js 15 deployable pinned to Render free web service for production v1 (Node 22) with free external keep-alive ping every 10 min; Vercel Hobby previews only (non-commercial v1 deploy pinned to Render); no new service/container/host | team free-hosting practice; console is server-rendered routes in the existing deployable |
| Networking topology | Browser makes same-origin requests only: `/console/**` pages, `/api/console/*` BFF routes, existing APIs/assets; zero external font/icon/chart/analytics/third-party requests; no outbound browser provider calls; server-side existing U1–U7 provider calls unchanged/stubbed in tests; CSP-friendly no inline external script/font; `/api/console/**` excluded from middleware generic origin pre-check so BFF guard order (401→403→400→404) holds; `/console/:path*` protected redirect to `/signin?next=<encoded path>` | NFR41.5/42.2/42.3/42.6; free tier; no new infrastructure |
| Storage strategy | U8 owns **zero tables and zero migrations**; reads existing Postgres via owning-unit query ports (U1–U7); writes only through owning-unit commands; browser sessionStorage holds only active projectId (no PII/secrets); no new DB/object store/cache | U8 owns no business record (unit-of-work boundary); no migration to roll back |
| Environments | Dev/local (PGlite), e2e Playwright (reused dev servers 3100 seeded, 3101 empty install; console specs seed/additive fixtures as needed), production Render free; no staging at this scale | team deployment practice; no paid environment |
| IaC approach | Application code under `src/app/console/**`, `src/components/console/**`, `src/foundation/console/**`, `src/app/api/console/**`, new `src/app/console/console.css`, additive `src/middleware.ts` `/console` protection + `/api/console` origin pre-check exclusion, additive `/signin` validated `next` parameter, new `scripts/console-budget.mjs`, tests/specs; no cloud IaC resources | U8 adds no cloud resource; infra is app code + scripts |
| Resource sizing | Server Components stream shell/skeleton; independent reads in parallel per screen; no server cache of owner data; cursor limits <=50; bounded activity lists; client islands small; console First Load JS budget <=180 KB gzip enforced by `scripts/console-budget.mjs`; route shell p95 <=2 s warm (measurement protocol in NFR design); portfolio p95 <2 s on fixed 4-project dataset; async visible status <=60 s; Playwright gate runs existing dev servers + console specs including axe/keyboard/focus/reduced-motion/zoom/viewports/no-external-requests/no-secret-PII | NFR41.1–41.8; free host request limits; no chart/font libraries |
| Secrets/config | No new env vars or paid keys. Existing server-only `SESSION_SECRET`, `APP_ORIGIN`, `TICK_SECRET`/provider env unchanged; `SESSION_SECRET` signs cookie, `APP_ORIGIN` used for same-origin BFF checks; Instagram token/credential fields never in props/localStorage/sessionStorage/URL/logs/screenshots; secrets server-only and never bundled; no client secret reads | NFR42.3/42.6; team no-secret-in-log/bundle practice; budget constraint |
| Background jobs | None added by U8; existing U2/U4/U5/U6/U7 jobs/ticks unchanged; console only triggers existing owner commands and reads job/render status (bounded poll while in-flight) | U8 read/compose + command boundary; no new queue/worker |

## Infrastructure Services

| Service | Role | Configuration | Notes |
|---|---|---|---|
| Next.js app on Render free web service (existing) | web/SSR + route handlers | `/console/**` routes, console layout/CSS, `/api/console/*` BFF, additive middleware/signin; Node 22; same build/deploy; keep-alive ping | no new deployable; legacy pages stay |
| Existing Postgres (U1–U7) | data via owning units only | U8 no tables/migrations; U1–U7 query/command interfaces called server-side; PGlite tests | no direct U8 table access/writes |
| U1 owner session / `/signin` / middleware (existing + additive) | auth boundary | `/console/:path*` protected in middleware; `/signin?next=<console path>` validated segment-bound allowlist (`/console` or `/console/`), default `/queue`; server page session check; BFF 401/403/400/404 order | legacy sign-in `/queue` behavior/tests unchanged |
| U1–U7 typed unit modules (existing + additive ports) | read/compose + command owners | U8 view builders call typed query ports; console BFF delegates to owning-unit commands; additive ports: U1 `setAutonomyMode`, U2 `previewOperation`/`confirmOperation`/provider config, U3 `runResearch` (existing), U5 `disconnect`; documented before code | no cross-unit table writes; U8 owns no business rule |
| Playwright + axe-core + Vitest/PGlite (existing toolchain) | verification | new `tests/e2e/console*.spec.ts` added to `npm run test:e2e`; Vitest console view/BFF/component tests; existing 80/80/80/75 coverage floor; `scripts/console-budget.mjs` after build | no new test dependency; no live provider calls |
| Browser storage | minimal UI state | sessionStorage active projectId only (cleared on tab close); tokens never stored; drafts ephemeral component state only | NFR42.3 |
| Sign-in page `/signin` (existing, additive) | console entry/return | accepts only validated internal `/console`/`/console/...` next; else `/queue`; error/success plain messages; legacy e2e waits remain `/queue` on direct sign-in | backward compatible |
| Render/Vercel hosting config (existing) | hosting | Render free web service production v1 + free keep-alive; Vercel Hobby preview only | no paid hosting |

## Shared Infrastructure

| Shared Resource | Owner Unit | Consumer Units | Access Boundary |
|---|---|---|---|
| Next.js deployable/routes | U1–U8 | U8 adds `/console/**` + `/api/console/*` only | additive; legacy/retired routes/modules untouched |
| U1 session/owner guard/middleware/signin | U1 (U8 additive next + middleware console rule) | U8 | validated next path; no secret leak; legacy behavior preserved |
| U1–U7 typed queries/commands | each owning unit | U8 read/compose and BFF delegate | no direct table writes; additive typed ports documented |
| Postgres/migrations | U1/U2/U6/U7 etc | U8 via unit ports only | U8 owns no tables; no U8 migration |
| Playwright/axe/Vitest toolchain | existing test setup | U8 + U9 | existing deps only; coverage thresholds unchanged; new console specs added to test:e2e; no live calls |
| Design tokens CSS | retired `src/ui/tokens.css` | console own `src/app/console/console.css` | new file only; retired tokens not modified; system font stacks/no downloads |

## Failure and recovery

- **Unauthenticated/expired session:** `/console` middleware/server guard redirects `/signin?next=<path>`; after sign-in returns to validated console path; BFF answers 401; no data read before auth. Invalid/external next falls back `/queue`; no open redirect.
- **BFF guard/unit failure:** shared guard returns 401/403/400/404 before command; owning-unit refusal mapped to plain sentence with closed log fields `{route,action,projectId?,errorCode}`; failed write rolls back via owning unit; client keeps inputs/previous values and shows banner; no stack/secret/PII.
- **Block read failure:** view builder isolates failed section `{ok:false,failedSection,message,retained?}`; page renders other blocks with skeleton/banners and retained values marked `last updated`; retry safe; no fake zero.
- **Stale approvals/cap/provider/refund/pre-op:** stale hash/version refusal refreshes Approvals card with no mutation; cap raise/overcap refusal keeps previous caps/values; provider switch refusal retains previous provider; refund Processing/Succeeded/Failed/manual resolve shown without auto-retry; pre-op stale estimate/cap refusal shows plain message, no provider call, refreshes preview; at cap offers Wait/one over-cap/raise. No self-approval/Authorization mint by U8.
- **Token/secret incident:** controlled token inputs cleared and DOM input empty after submit/close/success; BFF logs never include bodies; no storage; source scan/no-danger; automated planted-secret/PII tests in DOM/props/storage/logs/console/screenshots; if leak detected test/CI blocks merge.
- **Middleware/Next build failure:** `npm run build` fails, CI blocks deploy; rollback is previous Render build redeploy; no migrations; legacy routes still served. `scripts/console-budget.mjs` failing blocks CI; fix bundle rather than raising budget.
- **Playwright/e2e failure:** Bolt 8 gate requires console specs + existing specs green; traces/screenshots retained on failure in test-results only (not production/public, no secrets asserted); no deploy on red.
- **Cost/resource limits:** no paid service, CDN, font, analytics or new dependency; Render free + keep-alive unchanged; budget gates enforced by build/CI tests; no new env required.

## Cost

No paid service, recurring fee, external font/CDN/analytics, cloud resource or new dependency; same Render free service + free keep-alive, existing Postgres/units, existing Playwright/axe/Vitest toolchain. Cost remains within ₹100–500 one-time / free hosting v1 constraints; live credential rotation/hosting terms from earlier units remain standing prerequisites for live U5/U6.
