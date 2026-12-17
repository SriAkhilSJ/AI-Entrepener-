# Code Summary — u8-console

## What was built

- **Console routes & shell** (`/console`, `/console/approvals`, `/console/projects/[projectId]`, `/studio`, `/brain`, `/console/settings`): server-rendered pages gated by `requireConsoleOwner` (`/signin?next=...` redirect before reads), scoped `console.css` tokens/focus ring/reduced-motion/breakpoints, `ConsoleShell` with landmarks, skip link, breadcrumb, sidebar nav, mobile focus-trapped drawer, toast region.
- **U8 read-compose foundation** (`src/foundation/console/*`): safe DTO types, plain-error/closed-log helpers, INR/IST formatting, safe-link allowlist, strict shared Zod schemas, view builders (`portfolioView`, `approvalsView`, `projectView`, `studioView`, `brainView`, `settingsView`) with parallel owning-unit reads, bounded lists (≤50), per-section `{ok:false, failedSection, message, retained, lastUpdated}` isolation, and honest unavailable/not-enough-data states (no fake zeros).
- **Console BFF** (`src/app/api/console/*`): shared `consoleGuard` enforcing exact order session (401) → same-origin write check (403) → strict Zod body (400) → project ownership (404) → delegation, closed log fields `{route, action?, projectId?, errorCode}`, safe JSON error envelopes, and all planned `POST` routes (projects canonical create + optional connect only, lifecycle, settings, preview/confirm/run, brain ask/research/plan-change, decide, learning answer/run, refunds + resolve, caps raise/overcap, provider switch, Instagram connect/disconnect, studio retry/open, data requests). No GET/query command bypass.
- **Additive owning-unit ports**:
  - U1 `setAutonomyMode` + `readOwnerIdentity` (`owner-profile.ts`).
  - U2 `operation_confirmation` table + `over_cap_authorization.expires_at` migration/schema; `operations.ts` (`previewOperation`, `confirmOperation`, `consumeOperationConfirmation`, `runNow`, `readProviderControls`, `switchProvider`, snapshot fingerprint); `readCapsView`; ledger 15-min overcap TTL enforcement + expired refusal; ProviderHub `confirmedOperation` snapshot guard and overcap authorization passed into the real `reserve` path.
  - U3 `runResearch` forwards `confirmedOperation` to every hub call.
  - U4 `authorizeRefund` (real submit/approve/authorize chain) and `retryRender` (owner/project/item scoped, guaranteed local fallback).
  - U5 `connectInstagramWithToken`, `disconnectInstagram`, `readConnectionDisplay` (no token, `tokenExpiry: null`).
  - U6 `readPortfolioMoneySummary`, `readProjectSalesPanel` (safe DTOs, no buyer PII/provider payloads).
  - U7 `readCampaignRoi`, `readPatternForDecision`, `proposeLatestDecisionPlanChange` (never auto-approves).
- **Middleware/signin**: `/console` protected with `next` return path, legacy paths unchanged; `/api/console/*` write origin pre-check skipped so BFF owns 401→403→400→404; `safeSigninNext` allowlist only `/console` or `/console/...`; `/signin` passes validated `returnTo` (default `/queue`).
- **Fixtures/gates**: env-gated `SEED_CONSOLE_FIXTURE=1` via `seed-console.ts` (test/dev only, 4 projects + screen fixtures); isolated Playwright console project on 3102; five `console-*.spec.ts` specs; `scripts/console-budget.mjs` (132.3 KB gzipped vs 180 KB limit) and `scripts/console-timing.mjs`; package scripts additively extended (`test:e2e`, `test:perf:console`, `ci`); no new dependency/env var/paid service.
- **Contract addendum** appended to `inception/contract-design/contract-summary.md` before application code.

## Assumptions and deviations recorded

- W8 confirmation stores an immutable snapshot (provider/model/capability/quality/estimate/expected benefit/target/optional overcap id) + sha256 `snapshot_fingerprint`; `consumeOperationConfirmation` re-previews and refuses `CONFIRMATION_STALE` on any change; hub refuses stale snapshot before any provider dispatch.
- Over-cap authorizations carry `expires_at = issued_at + 15 min`; expired rows are refused by ledger `reserve` and shown as `Expired` in `readCapsView` (plus `Consumed`/`Active`). `runNow`/hub reserve with the bound overcap id consume it exactly once on the real reservation path.
- **Create deviation (review-requested):** `POST /api/console/projects` creates via U1 and optionally connects U5 only; no auto first run and no `run_refused`; first run goes through W8 on the Project screen.
- U5 token expiry is not stored, so `readConnectionDisplay` returns `tokenExpiry: null` and UI renders "Expiry not reported".
- U5 disconnect from `Connected` passes through `Revoked → Disconnected` using the existing audited state machine because the existing table does not allow `Connected → Disconnected` directly.
- Campaign ROI reads U7 `learning_metric_fact` payloads carrying `campaignId`; with none it returns `available: false`.
- No Vercel/IaC files created; `.github/workflows/ci.yml` unchanged.
- Out-of-scope advisory: several Playwright specs are intentionally broad smoke/a11y checks; the full browser gate and production timing gate remain owned by Build and Test/checkpoint.

## Verification actually run

- `npx vitest run tests/console tests/api/u8-console.test.ts tests/api/u8-console-middleware.test.ts tests/api/u8-console-nfr.test.ts`: **20 files, 135 tests passed** (after review-01 fixes; initial run 131).
- `npm run typecheck`: passed.
- `npx eslint` on new/modified U8 files: 0 errors (only minor warnings, plus pre-existing unrelated warnings during build).
- `npm run build`: passed; `/console*` routes built with First Load JS 130 kB.
- `node scripts/console-budget.mjs`: **132.3 KB gzipped (15 chunks, limit 180 KB)** — within budget.
- `node scripts/console-budget.mjs --help` and `node scripts/console-timing.mjs --help`: passed.
- `node scripts/console-timing.mjs` (local production build, isolated seeded fixture): **passed** — cold start 190 ms (excluded), warm p95 `/console` 210 ms, `/approvals` 131 ms, `/settings` 165 ms, `/brain` 165 ms, `/studio` 121 ms, project 184 ms (limits 2000 ms).
- **Not run here:** full Playwright browser gate (`npx playwright test tests/e2e/console-*.spec.ts`) and full coverage suite (owned by Build and Test/checkpoint).

## Review-01 fixes

- Timing gate now boots production server with isolated `test-results/console-timing-*` PGlite dir and a guarded test-only seeding path (`CONSOLE_TIMING_FIXTURE=1` + `SEED_CONSOLE_FIXTURE=1` + `SEED_ON_BOOT=1`), derives real seeded project UUIDs from `/api/projects`, resolves `:projectId` routes, and signs in via `/signin?next=/console` (avoids cached `/queue` prefetch redirect). Verified end-to-end with `node scripts/console-timing.mjs`.
- Over-cap research: `ReserveOptions.authorizedOperationRef` binds ledger authorization check to confirmed base `operationRef` while each research hub call reserves under its derived `<base>:search:N` ref; Hub passes base ref; cumulative cap remains bounded by authorization amount and only derived calls for that base may draw on the single consumed authorization; `OVER_CAP_AUTHORIZED` audited once. Added real-ledger+hub integration test in `tests/console/overcap-execution.test.ts` proving one reservation/one consumed authorization/one dispatch.
- Lifecycle BFF parses strict body before ownership (400 before 404) with route test for invalid body + foreign/missing project.
- Create-project dialog clears connect token state on every response (success/failure) via `tokenStateAfterCreateSubmit` with helper test.
- Portfolio view/screen no longer fabricates defaults: `budget` null when caps failed/no project, `activeCount`/upcoming counts null render explicit unavailable text; section/banner retained; tests added.
