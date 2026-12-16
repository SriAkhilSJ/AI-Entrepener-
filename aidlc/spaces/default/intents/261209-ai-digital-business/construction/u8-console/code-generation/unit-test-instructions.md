# Unit Test Instructions — u8-console

> Review copy: this file is committed and pushed on branch `u8-console` under `aidlc/spaces/default/intents/261209-ai-digital-business/construction/u8-console/code-generation/` alongside `code-generation-plan.md` for end-to-end review on GitHub.

## Framework and environment

- Vitest 3 (`npx vitest run`), Node 22, in-process PGlite Postgres, existing `tests/setup.ts` (`freshDb`, `clearU2Tables` extended for the additive U2 `operation_confirmation` table) and existing U1–U7 fixture helpers. No new test framework or dependency.
- Playwright existing `@playwright/test` + `axe-core` (already devDependencies) for Bolt 8 browser gate; new console project isolated on port 3102 with its own seeded PGlite dir (`SEED_CONSOLE_FIXTURE=1` test-only fixture, non-production only), leaving legacy servers 3100/3101 untouched. No new dependency.
- Live external calls are never made: U2 provider hub/choose/ledger are real on PGlite with injected provider stubs where needed; U3 `askBrain`/`runResearch` use test hub stubs; U4/U5/U6/U7 real modules on PGlite with fake/test-only secrets and fake customer refs; network spies assert zero `fetch`/provider calls for preview/confirm/run/refund/learning/data tests. `playwright` server env uses fake e2e secrets only.
- Coverage floor: lines/statements/functions 80, branches 75 (existing `vitest.config.ts`, unchanged). The unit-scoped run does not judge the project-wide floor because it excludes other units' tests; Build and Test/checkpoint runs the full assembled suite and must not lower thresholds.
- Test-after posture (team contract): implement each layer, then write and run its tests; existing legacy tests must remain green. No test is written to always pass.

## Exact unit-scoped commands

Primary unit/integration command (run after each layer and before review):

```bash
npx vitest run tests/console tests/api/u8-console.test.ts tests/api/u8-console-middleware.test.ts tests/api/u8-console-nfr.test.ts
```

Bolt 8 Playwright browser gate (requires build/dev servers configured by `playwright.config.ts`; run in Build and Test/checkpoint, not inside the Vitest unit command):

```bash
npx playwright test tests/e2e/console-portfolio.spec.ts tests/e2e/console-approvals.spec.ts tests/e2e/console-project.spec.ts tests/e2e/console-settings.spec.ts tests/e2e/console-accessibility.spec.ts
```

Production budget and timing gates (after `npm run build`; wired in `npm run ci` per infrastructure design):

```bash
node scripts/console-budget.mjs
npm run test:perf:console
```

Full unit checkpoint command owned by Build and Test/checkpoint (`npm run ci` runs typecheck, lint, test:shop:no-live, test:coverage, build, budget, test:e2e, timing; engine checkpoint command `npm run typecheck && npm run lint && npm run test:coverage && npm run build` also applies):

```bash
npm run ci
```

Typecheck/lint before review: `npm run typecheck` and `npx eslint` on new/modified files (or `npm run lint`).

## Test files and scope (Standard strategy, 5–8 per component + integration)

Unit and integration under `tests/console/`:

| File | Covers |
|---|---|
| `tests/console/operation-confirmation-schema.test.ts` | additive U2 `operation_confirmation` table/columns/checks/enums/indexes/primary key; invalid kind/blank ref/note/negative estimate/expiry order/consumed<issued rejected; clear helper empties rows; existing tables untouched |
| `tests/console/u1-autonomy-identity.test.ts` | U1 `setAutonomyMode` owner/project guard/enum/invalid input/update + `project.autonomy_mode_changed` audit/same-mode no-audit/foreign NOT_FOUND; `readOwnerIdentity` email only/no password hash/missing null; existing U1 tests green |
| `tests/console/u2-operations.test.ts` | `previewOperation` provider/quality/caps mapping + zero writes/fetch/expected benefit; `confirmOperation` exact estimate/cap checks/stale/cap refusal/single-use row + `OPERATION_CONFIRMED` audit atomic rollback; `consumeOperationConfirmation` bound to ref/project/operationRef/kind/estimate/expiry/single-use; `runNow` manual requires+consumes confirmation, paused/cap/in-flight/rate-limit refusals no job, create_first_run enqueues without confirmation, no provider call/retired import; `readProviderControls` no keys; `switchProvider` evaluation required/refusal retains previous/reorder + `PROVIDER_SWITCHED` audit; `readCapsView` caps/pending overcap read-only states/foreign isolation |
| `tests/console/u4-refund-render.test.ts` | U4 `authorizeRefund` real submit/approve/authorize chain exact refund hash/amount/owner scope/refusals/no Authorization on failure/no provider call; `retryRender` owner/project/item scope/local fallback/startRender spy/no provider call |
| `tests/console/u5-connection.test.ts` | U5 `connectInstagramWithToken` stores fake token via U1 secret (not returned/logged)/connect failure cleanup; `disconnectInstagram` removes token idempotently + state Disconnected audit + queue/history untouched; `readConnectionDisplay` mapping/tokenExpiry null/no token; owner/foreign guards |
| `tests/console/u6-read-models.test.ts` | U6 portfolio money summary confirmed vs estimate/commission/expense/profit/ROI/available false; project sales panel delivery expiry/count/maxDownloads, refund states/manual resolve, content deals deliverables/state/payment confirmed, commission summary, retention/privacy summary; no buyer PII/provider payloads; project isolation/no writes |
| `tests/console/u7-read-models.test.ts` | U7 campaign ROI aggregation by campaignId sale/spend/unprofitable/ROI null/no facts available false/ignore malformed; `readPatternForDecision` confidence/pattern/outcome or null; `proposeLatestDecisionPlanChange` newest unused DecisionRecord/attempt=1+streak/active-plan/owner-question/no-change refusals/creates one U4 ReviewItem/never approves/paused/foreign; no retired table access |
| `tests/console/format.test.ts` | paise/INR/negative/large formatting, percentages/deltas, IST date/reset/greeting boundaries, pluralization, no domain totals |
| `tests/console/safe-link.test.ts` | `/go/...`, `/buy/...`, `http(s)` allowed; `javascript:`, `data:`, `vbscript:`, `file:`, protocol-relative, backslash/control/malformed rejected as plain text |
| `tests/console/validation.test.ts` | every form validation rule/boundary/strict unknown-field rejection/trim; create name 1..80 (authoritative U1 schema), niche 1..200, model enum, Mode B connect/connect-later/token; decide tuple/schedule/edit patch/reject reason one line 1..500; ask 1..1000; answer 1..500; refund/amount/reason; caps raise int>=0/note 1..500; overcap opRef 1..200/estimate>=1/note 1..200; provider enum; instagram fields; data format json|csv/deletion confirm `DELETE`; errors name field, never echo secret/token/answer |
| `tests/console/view-builders.test.ts` | each screen view builder DTO mapping, parallel owning-unit reads/no waterfall, bounded cursor/list limits<=50, one failed section `{ok:false,failedSection,message,retained?}` while others render, retained last-updated marker, empty/paused/disconnected/budget/render-failure/NotEnoughData/owner-question/absent-U6-U7 states, no fake zero, campaign ROI/unprofitable names, weakest gate source numbers, no raw PII/secrets/tokens in DTOs |
| `tests/console/components.test.ts` | static render of primitives/screens to markup: landmarks/roles/labels/aria-busy/aria-current/table semantics, StatusBadge dot+word, InlineChart inline SVG role=img+text title, Skeleton no zero, Banner roles, KpiCard labels/sources, data-testid hooks, safe-link fallback, no `dangerouslySetInnerHTML`, no external URLs/scripts/fonts/libs; pure client reducer/validation helpers for token clearing/notice mapping |
| `tests/console/signin-next.test.ts` | additive `/signin` next allowlist: `/console`, `/console/settings`, `/console/projects/id?notice=run_refused` allowed; `/consolex`, `//console`, `/console\\evil`, `https://evil`, `javascript:`, `%2Fconsole` double-encoded, control chars reject→`/queue`; absent/array/null default `/queue`; legacy direct sign-in behavior preserved |
| `tests/console/timing-budget.test.ts` | budget script manifest sum/gzip/180KB threshold/exit code/helper; timing script percentile/p95 of 20 samples, warmup excluded, route failure above 2000ms, cold start excluded; CLI flags/help; no network/Playwright launch in unit test |
| `tests/console/security-scan.test.ts` | static source scan: no direct table/Drizzle/SQL writes in U8 modules/routes, no retired-table names, no `src/foundation/{mind,voice,shop,queue,rules,clock}` imports, no `dangerouslySetInnerHTML`, no external asset/font/script URLs, no token/answer/body logging, additive ports touch only owning tables, retired modules/pages untouched, no self-approval/Authorization mint outside U4 owning port, storage allow-list active projectId only |

API tests under `tests/api/`:

| File | Covers |
|---|---|
| `tests/api/u8-console.test.ts` | all `/api/console/*` routes: unauthenticated 401; write wrong/missing Origin 403 (session first); invalid/unknown body strict Zod 400 INVALID_INPUT; foreign/missing project 404 NOT_FOUND; delegation spies exact owner/project/args; canonical create one call (U1 create first, optional connect/first-run failure keeps project/warnings, U1 refusal no project); preview/confirm/run/research/retry authorizationRef/estimate/opRef binding; decide exact version/contentHash stale 409/edit→Waiting/reject reason; authorizeRefund+executeRefund chain; caps raise/overcap; provider switch refusal retains previous; instagram token never in response/log/audit; learning answer never echoed; data deletion requires DELETE; plan-change never auto-approves; studio open never approves; responses safe no stack/SQL/secret/PII; no command bypass GET/query |
| `tests/api/u8-console-middleware.test.ts` | real Next `src/middleware.ts` + BFF integration: unauthenticated wrong-Origin POST `/api/console/*` → 401 (origin pre-check skipped only for console); valid session wrong Origin → 403; invalid body → 400; foreign project → 404; legacy `/api/projects` wrong-origin write still 403 via middleware; unauthenticated `/console` redirects `/signin?next=%2Fconsole...`; legacy `/queue` redirect `/signin` no next; forged/revoked cookie refused server-side before reads; sign-in next return path preserved; legacy `/signin` default `/queue` |
| `tests/api/u8-console-nfr.test.ts` | NFR logging/error shapes: closed `{route,action?,projectId?,errorCode}` fields only, planted fake secrets/tokens/PII/question/answer/note absent from logs/responses/audit, mapped plain errors no stack/SQL/code-as-message; response shapes and PGlite integration latency sanity; zero external fetch calls; view/read/compose and route boundary checks |

Playwright specs under `tests/e2e/` (Bolt 8 browser gate):

| File | Covers |
|---|---|
| `console-portfolio.spec.ts` | sign-in redirect+return to `/console`; 4-project portfolio KPI/rows/charts/campaign ROI/weakest gate source numbers vs not enough data; empty/loading/error states; create modal focus/validation/retained values/U1 refusal/optional connect warning notice/Escape/focus return; paused/disconnected counts; axe scan |
| `console-approvals.spec.ts` | queue cards content/listing/DM/plan/niche previews; approve exact tuple; stale refresh no mutation; edit invalidates to Waiting; reject requires reason; held/disconnected banners; `?item=` focus; keyboard path Portfolio→Approvals→approve/edit/reject→Project→Settings; axe scan |
| `console-project.spec.ts` | Project KPIs labels/sources, Open-only queue→Approvals, Brain ask cited/refusal/labels, Instagram states/reconnect/disconnect, caps/choices/read-only overcap list, Sales panel confirmed vs estimate/delivery expiry+count/refund states/content deals/campaign ROI/Unprofitable, Learning panel NotEnoughData/pattern/owner answer, studio render failure/retry local fallback/Open→Approvals (never approve), W8 preview five fields/Cancel zero calls/Proceed single-use/stale refusal/at-cap choices; axe scan |
| `console-settings.spec.ts` | autonomy save/failure retains previous; caps raise/overcap pending list; provider switch evaluation/refusal retains previous; security labels/session policy; Instagram connect/reconnect/disconnect token cleared; data export/deletion states/retention; legacy direct sign-in lands `/queue`; axe scan |
| `console-accessibility.spec.ts` | axe zero violations (`wcag2a`,`wcag2aa`,`wcag21a`,`wcag21aa`) every console screen; keyboard path/focus; modal/drawer focus trap+Escape+return; reduced-motion stops orb/rings/scanline/waveform; 200% zoom; breakpoints >=1180/1000–1180/760–1000/<760/<520; primary target >=44px/icon >=36px via `getBoundingClientRect`; only same-origin network requests; planted secret/PII absent DOM/props/storage/console logs/screenshots; legacy 9 specs untouched/green |

## Mocking and stubbing guidance

- Use real U1 `projectRepo`/audit, real U2 `choose`/`readCaps`/`setPortfolioCap`/`authorizeOverCap`/ledger/`jobs`/`readCaps` and real additive `operations`/`readModels` over PGlite; stub provider hub/clients/network (`global.fetch` spy throws/records) so no live call occurs. Provider config/quality/cost fixtures are written directly via U2 repository rows or additive helpers in tests (not via U8).
- Use real U3 `decisionStore`/`brainRepo`/`strategyMaker`/`runResearch` with a stub `ProviderHub` for research/ask route tests; real U4 `reviewDesk`/`approvalGate`/`renderService` with real review/approval/authorization rows; real U5 connection/secret store with fake test token (`DATA_KEY_V1` test key already in setup), never a real secret; real U6 repos/services with fake test buyer refs/amounts; real U7 repo/weekly/playbook/plan-change modules.
- Auth/CSRF route tests use real U1 owner sessions and `Origin: APP_ORIGIN` fixtures copied from existing U4/U6/U7 route tests; missing/wrong credentials produce expected 401/403. Middleware integration tests import/run real `src/middleware.ts` for request URLs/locales and cookies, not a reimplementation.
- Clock injection: fixed `NOW` and U1/U2/U4/U5/U6/U7 runtime `now` seams for IST day/cap reset, confirmation TTL/expiry, timing bounds, business dates; no real waits.
- Logger capture: inject test logger or mock shared logger and assert exact closed field sets; read PGlite `audit_entry` to assert C2 audit shape/subjects/details and absence of planted secrets/PII/tokens/answers/bodies.
- Network/resource spies: `global.fetch` spy, Playwright route/request interception asserting same-origin only; no external font/chart/script/analytics requests; no `dangerouslySetInnerHTML`.
- Playwright fixture: `src/db/seed-console.ts` invoked only through `SEED_CONSOLE_FIXTURE=1` in the isolated console dev server (3102) with fake-only deterministic data; legacy server fixtures/seeds unchanged; unit tests use `freshDb` + test fixtures rather than starting Playwright servers.
- Timing/budget scripts unit tests call exported pure helpers with temporary fixture directories/manifests; do not launch browser/servers inside Vitest.

## Test data management

- `freshDb(db)` resets all units including extended `clearU2Tables` (now `operation_confirmation` truncated), then seeds owner/1 project. Test fixtures create additional owners/projects with explicit UUIDs; all IDs valid UUIDs; owner scope/foreign-project tests use two owners and two projects.
- Fixed clocks around IST midnight (00:00 IST reset), confirmation TTL boundaries (15 minutes), run rate-limit 60 s, timing sample percentile calculations, and dates around UTC/IST day boundaries for campaign ROI/learning/analysis.
- Fake secrets/PII for negative assertions are clearly fake planted values (e.g. `sk_test_CONSOLE_PLANT`, `owner@example.invalid`, fake buyer `buyer-fixture-1`), never real credentials; tests assert they never appear in responses/logs/audit/DOM/storage/screenshots.
- Data fixtures for U6 sales/refunds/deliveries/content deals/commissions use real repository/service functions with fake integer paise amounts (e.g. ₹499 / 49,900 paise), deterministic timestamps; U7 metric facts with campaignId payloads; U4 review items via real `submitReviewItem`/content items via real `createPlan`/`createItem`/render/evaluation helpers; no direct tests-only bypass on production paths.
- Playwright console fixture seeds 4 projects total (one existing seeded project + 3 additive) plus distinct states (paused, disconnected, active with flat metrics) and all screen states required by the five specs; no real customer PII or secrets; data dir isolated per server.

## Test-after order

1. Verify workspace boundaries, record contract addendum (Step 1) and record commands (Step 2).
2. Data model: U2 `operation_confirmation` migration/schema/clear helper (Step 3), then schema tests (Step 4).
3. Additive owning-unit ports/read models (Step 5), then port/read-model tests (Step 6).
4. U8 read-compose foundation (Step 7), then format/safe-link/validation/view-builder tests (Step 8).
5. BFF shared guard/routes (Step 9), then API/NFR tests (Step 10).
6. Middleware/signin additive change (Step 11), then middleware/signin tests.
7. Console shell/CSS/pages/static components (Step 12), static component tests (Step 14).
8. Interactive client islands (Step 13), pure helper tests (Step 14).
9. Playwright fixture/config/specs/budget/timing/package wiring (Step 15), script helper tests.
10. Security/module scan, code-summary/traceability/source-manifest, final verification (Step 16); Build and Test/checkpoint runs full `npm run ci` with Playwright, budget, timing, coverage floor unchanged.
