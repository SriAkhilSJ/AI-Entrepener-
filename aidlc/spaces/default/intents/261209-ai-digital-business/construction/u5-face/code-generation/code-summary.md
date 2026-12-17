# Code Summary — u5-face

**What was built.** The dashboard at `/`, the export on `/settings` with its streamed route, and the Run now button. Nothing on the dashboard computes a figure: the four reads are u1's, the two embeds are u3's and u4's own components, and the export is an allowlist over the tables the app already keeps.

**Test-after, per the contract.** Each layer was implemented, then its tests written and run: repository (`dashboard.ts`), business logic (`format.ts`, `export.ts`), API (`/api/export`, and the dashboard's use of the existing `/api/run`), frontend (the blocks, rendered to markup, and the two browser specs). The 80% line-coverage floor and the 3-second budget were treated as inputs.

---

## 1. Files

### Created

| File | What it is |
|---|---|
| `src/foundation/face/format.ts` | ₹ from integer paise, dates and times in IST, plurals, and the IST day start. Hand-written from the shifted instant, so the same paise and the same instant produce the same string on the server, in the browser and in CI. |
| `src/foundation/face/dashboard.ts` | The four reads in one `Promise.all` into one view model, plus the pause flag the Run now button needs. A failed read returns a failure; it never becomes a zero. |
| `src/foundation/face/export.ts` | The streamed export: every record table (27 of them), each read through an explicit field allowlist, batched and yielded as it is read, with the seven credential/lock tables documented in the file itself. |
| `src/app/blocks.tsx` | `MoneyBlock`, `ReachBlock`, `WaitingBlock`, `TodayList`, `NothingYet`, `DashboardUnavailable`, `DashboardHeader` — server components, every figure beside a visible label. |
| `src/app/run-now-button.tsx` | The client button: one press, one sentence back in a live region, disabled while paused with the sentence that says why. |
| `src/app/api/export/route.ts` | `GET /api/export`: owner only, streamed, `content-disposition: attachment`, `no-store`, nothing written down. |
| `src/app/api/run/route.ts` | Rewritten for this unit's plan Step 9: u3's route, plus **one manual run a minute** (security-design §1) consumed only when a press would actually start something. |
| `tests/face/format.test.ts` | 13 cases: paise, the Indian grouping, the paise remainder, a negative refund, an instant that falls on the next IST day, plurals. |
| `tests/face/dashboard.test.ts` | 15 cases: each read once, one view model, newest last, today-only window, the empty fold, four failure paths, and the reach fold's branches. |
| `tests/face/export.test.ts` | 11 cases: every table, nothing filtered by date, no secret or secret's name, the buyer's reference present and no card-shaped number, the field allowlist, streamed in batches, the IST filename. |
| `tests/face/render.test.ts` | 10 cases: the blocks rendered to markup — money first with labelled figures, the clicks definition, the waiting link, today's order, the fresh-install sentence, and a dead install with **no figures at all**. |
| `tests/face/bundle.test.ts` | 3 cases: no charting package installed, imported anywhere under `src/`, or drawn on a canvas. |
| `tests/api/export.test.ts` | 4 cases: 401 with no session and no rows; an attachment named for the IST day with all nine tables; no location, no stored copy, no cache. |
| `tests/api/run-from-dashboard.test.ts` | 2 cases: 401 with no session and no run; one press is one `manual` run and one sentence back. |
| `tests/e2e/dashboard.spec.ts` | 11 cases in a real browser: money first and the same number the Sales screen shows, the four headings in order, six reach figures with the definition, the waiting count matching the queue's own line, today's list, both embeds, the nav link, Run now's sentence, an axe scan, no chart chunk loaded, and first paint under 3 s on Fast 3G. |
| `tests/e2e/dashboard-empty.spec.ts` | 2 cases against a **second, empty install**: four zeros, one sentence pointing at the queue, no reach reading, an empty queue line, an empty day, and an enabled Run now button. |

### Changed

| File | Why |
|---|---|
| `src/foundation/facts/fold.ts` | One additive read: `foldReach` + `reachSummary` (the six figures, and the click-outs behind the clicks). The window is seven days, the snapshot rule is u3's own (newest per post), so the dashboard and the weekly read cannot disagree in method. |
| `src/app/page.tsx` | Was a redirect to `/queue`; it is now the dashboard, with the owner check before any read, the four blocks in reading order, two `Suspense`-wrapped embeds, and Run now. |
| `src/app/settings/page.tsx` | The export section: what the file contains, what it does not, and one link that produces it. |
| `src/app/nav.tsx` | One line: **This week** is first in the main navigation. The dashboard is the home screen (FR10.1), and without a link it was reachable only by typing the address. |
| `src/app/sales/needs-attention.tsx` | **A defect this unit's run exposed**, fixed: the "Delivered — the buyer's link is ready here" message was rendered inside the order's `<li>`, so the refresh after a delivery removed the row *and the message and the one-time link with it*. The message now renders beside the list and outlives the row. |
| `src/db/seed.ts` | `SEED_EMPTY_INSTALL=1` writes the account and the workspace and stops. Set only by the second e2e server. |
| `next.config.mjs` | `distDir` from `NEXT_DIST_DIR`, so two dev servers never write the same build directory. Default unchanged (`.next`). |
| `playwright.config.ts` | Two servers and two projects: the seeded install on 3100 (every other spec), an empty install on 3101 (`dashboard-empty.spec.ts` only). |
| `vitest.config.ts` | `esbuild: { jsx: 'automatic' }`, because the render test compiles a `.tsx` page component; `tsconfig` keeps `preserve` for Next. |
| `package.json` | `tests/face` joins `test:unit`; `test:face` added; both dashboard specs join `test:e2e` (so `npm run ci` and CI's existing step pick them up). |
| `README.md` | A dashboard-and-export section, this unit's unit-scoped commands, and the "built beyond the approved design" entries. |
| `aidlc/.../u5-face/code-generation/{traceability.json,code-summary.md,source-manifest.json}` | This stage's record. |

`.github/workflows/ci.yml` needed no change: it runs `npm run ci`, and `npm run ci` now runs the dashboard's unit, coverage, build and browser steps. `src/middleware.ts` needed no change either — `/` is not in its matcher, so the page performs the same owner check Settings performs (see Decision 6).
---

## 2. Decisions

1. **The reach fold lives in u1, not here.** The rule is that this unit renders numbers and never makes them, and a total on a screen is a total that can disagree with the ledger. `foldReach`/`reachSummary` were added to `src/foundation/facts/fold.ts`, next to `moneySummary`, and are tested through this unit's suite (four cases on the fold's branches). u5 still runs no `sum()`.
2. **Clicks are the app's own click-outs, not the snapshots' platform figure.** The six figures come from u1's snapshots (newest per post in the window, u3's rule); the clicks number is the count of `click_out` facts u4 writes for `/go/<token>`. That is functional-spec §3's row exactly, and it is why the block carries the definition line: *clicks are people who opened a link in a post*.
3. **The embeds are imports inside `Suspense`, not copies.** `page.tsx` imports `WeeklyPage` and `SalesPage` and renders each in its own boundary with a static sentence as the fallback, so a slow embed cannot hold back the four blocks above it.
4. **The export streams from a generator with a `rows` count per chunk.** The route logs `records` and `bytes` and nothing else. The allowlist is declared twice on purpose — once as the `select`, once as `EXPORT_FIELDS` — and the test asserts every row's keys equal it, so a column added to the schema fails the suite instead of leaving the app in the owner's download.
5. **The dead install shows no figures.** `dashboardView` returns a failure, the page renders one banner and `DashboardUnavailable`, and a render test proves the markup contains no `₹` and no money test id. A zero there would be a claim about the week that the app cannot support.
6. **The owner check is in the page, matching Settings.** `/` is not in `middleware.ts`'s matcher, and adding it would have meant editing a file this plan does not touch for a check the page makes before its first read. Unauthenticated → `redirect('/signin')`, never a partial render.
7. **The empty install is a second server, not a mock.** A fresh dashboard is a real state the browser suite could not otherwise reach (the ordinary e2e server is seeded with money, and an unseeded install has no account to sign in with). The seed gained one env-gated early return; the strategy is in the seed's own comment and in `playwright.config.ts`.
8. **Formatting is hand-written, not `Intl`.** One implementation, one string, on every machine: the suite asserts exact strings including a 12,34,567 grouping and an instant that crosses midnight in IST.

## 3. Deviations, recorded rather than hidden

| # | The plan said | What was built, and why |
|---|---|---|
| 1 | `src/app/api/run/route.ts` — owner only, 1/min | **Kept u3's route, then added the limit the plan asked for.** The route already existed with the owner check and a single-flight guard, so this unit's first pass added only the button and `tests/api/run-from-dashboard.test.ts`. Review finding 3 then added the missing piece: a `run:manual` bucket of one press a minute, consumed only when a press would actually start something — an in-flight run still answers "A run is already going." at 200 and cannot spend the minute. u3's own suite still passes unchanged. |
| 2 | `WaitingBlock` props `waiting, cap` — "at the cap it says so" | **No cap exists.** Nothing in the queue, the workspace or the design sets one; `waiting` with the queue link is what the data supports. The second line says how many decisions are standing between the AI and the next post. |
| 3 | The export flow says "exported 412 records" | **Not on the screen.** The download is a plain link, so the browser never reads the response's record count, and the file carries no count either (nothing summarised). The count is logged server-side (`export.completed`) as monitoring-design M4 asks. |
| 4 | `src/foundation/face/` only | **Three additions outside it:** u1's `foldReach`/`reachSummary` (Decision 1), the empty-install flag in `src/db/seed.ts` with `distDir` in `next.config.mjs` (Decision 7), and one line in `src/app/nav.tsx` so the home screen is reachable. Each is additive and recorded here. |
| 5 | Nothing about u4's screen | **One real defect fixed.** `sales.spec.ts` failed intermittently on this machine because the delivered-link message lived inside the order row and the post-delivery refresh removed both — so the buyer's one-time link could disappear before the owner copied it. The message was moved out of the row. It is the smallest possible change, and the suite is now stable across repeated runs. |

**Reported, not fixed elsewhere:** nothing outstanding.

## 4. Coverage and the checks, with the numbers from this machine

| Check | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | clean |
| Lint | `npx eslint .` | clean (0 errors, 0 warnings) |
| This unit's unit suite | `npx vitest run tests/face` | **54 passed** in 5 files |
| This unit's routes | `npx vitest run tests/api/run-from-dashboard.test.ts tests/api/export.test.ts` | **8 passed** |
| Whole unit suite, with the floor | `npx vitest run --coverage` | **833 passed** in 71 files; lines **92.32–92.36%**, functions 92.00%, branches 77.41–77.43% (floor 80/80/80/75 — met; the two runs of the same suite differ by four executed lines, so the range is reported rather than one figure) |
| `foundation/face` | (from the same run) | lines **99.56%** — `export.ts` 100%, `format.ts` 100%, `dashboard.ts` 94.59% |
| `app/api/export/route.ts` | (from the same run) | lines **80.7%** (the untaken lines are the mid-stream error and `cancel` paths) |
| `app/api/run/route.ts` | (from the same run) | lines **90.16%** (the untaken lines are the crash catch) |
| Production build | `npm run build` | compiled; `/` is **109 kB** first load — no chart library |
| Browser suite | `npx playwright test` | **57 passed**, including this unit's 13 (11 dashboard + 2 empty install) |
| Everything, in CI's order | `npm run ci` | green — see §6 |

The 3-second budget is measured, not assumed: `dashboard.spec.ts` warms `/`, throttles the browser to Fast 3G (150 ms latency, 1.6 Mbps down) and asserts First Contentful Paint under `3000 ms`, with the money figure visible.

### Tests that can fail

Each of these goes red if its guard is deleted, which is the property the plan asked for:

- **money is the first heading** — `dashboard.spec.ts` reads `#main h2` and expects `Money` first, then reach, waiting, today;
- **every number has a label** — the render test asserts each of the four money labels and the six reach labels is in the markup beside its figure;
- **the clicks definition is present** — the render test asserts `CLICKS_DEFINITION` is in the reach block, and the browser test asserts it on the page;
- **a failed fold renders a banner and not zeros** — four failure-path unit cases plus a rendered `DashboardUnavailable` that must contain `role="status"` and no `₹`;
- **the export contains every table and no secret** — nine tables, a planted ciphertext, the four server secrets, and a row-keys-equals-allowlist assertion.

### Not asserted, and why

- **"A slow embed cannot delay the first four blocks."** The guarantee is structural — two `Suspense` boundaries with static fallbacks — and the suite proves both embeds render and that the page is usable inside the budget. Forcing one embed to be slow would mean a test-only delay inside another unit's data loader, which is worse than the property it would prove.
- **A mid-stream export failure.** The route's catch (log + abort the stream, keep no partial file) and `cancel` are exercised by no test; the download has nothing on disk to leak either way. Recorded here rather than claimed.

## 5. Credentials — for the owner, before connecting anything real

This unit reads **one** environment variable that is a credential: **`SESSION_SECRET`**, through the same `sessionFromRequest`/`requireOwner` pair every other owner-only route and page uses. The dashboard page and `GET /api/export` read it to verify the owner's cookie; nothing else.

It reads **no** Instagram token, no `TOKEN_ENCRYPTION_KEY`, no `RAZORPAY_*` and no `MODEL_API_KEY`. The export deliberately excludes `account_link` (the token, even as ciphertext), `account` (the password hash), `session`, `rate_limit`, `delivery` (the download-token hash) and `link_token` (a capability) — a test plants a token-shaped ciphertext and asserts it is not in the file.

So when Instagram, Razorpay and the model provider are connected, none of this unit's behaviour changes: it renders what the other units recorded, and its export keeps the same content policy.

## 6. `npm run ci`

`typecheck` → `lint` → the shop's no-live guard → `coverage` → `build` → `test:e2e`:

- `tsc --noEmit`: clean.
- `eslint .`: clean.
- `test:shop:no-live`: passed (the shop's provider guard).
- `test:coverage`: 829 passed, 71 files, 91.93% lines against the 80% floor.
- `build`: compiled, `/` at 109 kB first load.
- `test:e2e`: 57 passed, both servers, including the dashboard's 3-second budget.

## 7. Traceability

`traceability.json` carries every requirement, acceptance criterion, contract and security item this unit serves, the file that satisfies it and the test that proves it — `FR10.1`–`FR10.5`, `FR11.2`, `AC10.1.1`–`AC10.4.2`, `AC11.1.1`, `AC15.1.1`–`AC15.3.1`, `NFR3`, `NFR7`, `C8`, `C12`, `C14`, `C10` and the four security rows of `security-design.md`.

---

## Repair — review findings

Four findings from the u5 review, each fixed with a test that was made to fail first by removing the fix.

| # | Finding | The fix | The proving test (and how it was shown to fail) |
|---|---|---|---|
| 1 (Major) | The export claimed completeness with nine tables: `shop_product`, `publication` and `run` were absent, a sale's `productId` had no product record to resolve it, and the test compared the file against `EXPORT_TABLES` — the same constant the module builds it from, so a missing table could never fail. | `export.ts` now carries **27 tables**: every table this app writes a record to, minus seven credential/session/lock tables (`account`, `session`, `rate_limit`, `account_link`, `delivery`, `link_token`, `run_lease`). The file names those seven in its own `excluded` field, and `EXPORT_EXCLUDED` documents them. `products`, `shopProducts`, `publications` and `runs` are among the 27, so a sale's product id resolves inside the same file. | `tests/face/export.test.ts` › **carries every table this app writes a record to** — the expected names are written out **by hand in the test file**, not imported. Shown red by renaming the module's `runs` key: `expected [ … 'runs' ] to equal [ … 'runsREMOVED' ]`. Also `carries the three a review found missing` (a publication, a run and a sale→product pairing must all appear) and `names what it leaves out`. |
| 2 (Major) | The fresh-install sentence was keyed only to money being zero, so a live install with items waiting and no sale yet read "nothing has happened yet" over a real queue. | `dashboard.ts` gained `isFreshInstall` — two bounded reads, one queue item and one run. `empty` now needs **all** of: no money, no reach snapshot, no line today, no queue item, no run. An unreadable check answers `false`, so an install that cannot be read shows its numbers instead of claiming emptiness. | `tests/face/dashboard.test.ts` › **is not empty on a live install that has sold nothing yet** (money zero, three drafts in the queue → `empty === false`, honest zeros, `waiting > 0`), and **says the fold is empty only when the whole install is empty** (`reset` → `empty === true`). Shown red by dropping `&& fresh` from the guard: `expected true to be false`. |
| 3 (Minor) | Run now was single-flight only, not rate-limited to one a minute as `nfr-design/security-design.md` §1 says. | `src/app/api/run/route.ts` consumes a `run:manual` bucket (1 per 60 s) **only when a press would actually start something**: an in-flight run is checked first and still answers "A run is already going." at 200, so it cannot spend the minute. A second press inside the minute is `429` with one sentence naming the minute and saying the queue is unchanged. | `tests/api/run-from-dashboard.test.ts` › **is refused a second time inside the same minute**, plus **does not spend the minute on a press that only reports the run already going**. Shown red by setting the bucket's `max` to 5: `expected 200 to be 429`. u3's own `tests/api/run.test.ts` still passes (6 tests), including its two-clicks-one-run case. |
| 4 (Minor) | The 3-second test asserted First Contentful Paint, not that the money was there. | `tests/e2e/dashboard.spec.ts` now throttles to Fast 3G after a warm visit, times the navigation itself, and requires the **Money heading and its figure in the DOM** before stopping the clock — then checks the other three block headings, so "usable" is not one number. | **the money is on the page inside 3 seconds on a phone profile** — asserts `money-week` matches `/^₹[\d,]+(\.\d{2})?$/` and `elapsed < 3000`. Measured **under 2 s** on this machine (the whole test, including the warm visit, takes ~4 s). |

Final numbers after the repair, from the commands the brief names:

- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `npx vitest run tests/face`: **54 passed** in 5 files.
- `npx vitest run --coverage`: **833 passed** in 71 files; lines **92.32%** (a second run of the same suite reported 92.36% — the same 833 tests, four lines of timing-dependent branch), functions 92.00%, branches 77.41% (`foundation/face` at 99.56%).
- `npm run ci`: green — typecheck, lint, the shop's no-live guard, coverage (833 passed), build (`/` at 109 kB, no chart chunk), and **57 browser tests** in 4.3 minutes.
