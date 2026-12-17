# Code Summary — u3-mind

**Stage:** code-generation · **Date:** 2026-12-10 · **Status:** complete; `npm run ci` green end to end.

The daily run, the drafts with their reasons, the weekly read, the playbook and the
stop-loss. It is the part of the software that spends money and the part that can
decide to stop itself — so almost every decision below is about making a spend
impossible to exceed, an unsourced claim impossible to queue, and a resume
impossible for the AI to perform.

This build resumed an interrupted run. §7 records exactly what was found on disk,
what was wrong with it, and what was added.

---

## 1. What was built

### The unit (`src/foundation/mind/`)

| File | What it does |
|---|---|
| `run.ts` | One run, in the spec's order: pause → budget → facts → angle → drafts → checks → queue → record. Holds `budgetRefusal` (pure), `RUN_SENTENCES`, the single-flight guard, the 50-minute hard stop, the `run` handler and the `missed_run` handler. |
| `drafts.ts` | Ask, parse, check, queue. The limits (BR1.1), the completeness rules (BR2.1–BR2.4), the C11 draft moment, and the source rule end to end: https → allowlist → public address → no redirect → 2xx (S36–S37). |
| `image.ts` | Brief → template → a real 1080×1350 JPEG (encoder written here, no native build) → stored under 128 bits of randomness → `imageRef`. Over 2 MB or a failed render is a dropped post, never a queued one. |
| `weekly.ts` | Monday's reading: the week's five numbers, exactly one weakest gate (deterministic tie-break: earlier in the funnel), sales-first measurement of an applied change, one proposal with three options, and the revert. `weeklyView` is the screen's read. |
| `playbook.ts` | Uses, wins, confidence, an evidence sentence a person could check, and retire-don't-delete (BR4.4). |
| `angle.ts` | One run, one angle: a playbook entry with its evidence, or a stated hypothesis. |
| `stopLoss.ts` | Four zero-sale weeks → `pause()` through C18 → one plain summary. Counts a week once. `resume` is not imported. |
| `store.ts` | Reads and writes for the five tables. No decisions. |
| `registration.ts` | Registers `run` and `missed_run`, nothing else. |
| `model/client.ts` | One interface, 45 s timeout, `redirect: 'manual'`, a meter on every attempt, no body logging, and a live provider host that refuses to be built. |
| `model/prompt.ts` | The fixed prompt: role, forbidden areas, the source rule, the output schema, the comments quoted as untrusted data. |
| `model/shapes.ts` | zod for the answer. The model cannot write a price, an id or a state — those are not in the schemas at all. |

### The surface

- `src/app/api/run/route.ts` — **Run now**: owner session, same-origin, the same `runOnce` and therefore the same pause, caps, limits and single-flight guard.
- `src/app/api/plan-change/route.ts` — the revert **proposal** (a queue item, never an applied change), the niche change (save → resume → counter reset) and stop (records one line, leaves the pause).
- `src/app/weekly/page.tsx` + `pause-summary.tsx` + `last-change-card.tsx` — sales first, the one bottleneck with three numbers, the per-post table, the proposed change, the last change's measured outcome, and the pause summary with exactly two choices.
- `src/app/nav.tsx`, `src/middleware.ts` — the Weekly read is reachable from every page and is behind the login.
- `src/app/api/tick/route.ts` — `ensureMindRegistered`, so the clock actually finds `run` and `missed_run`.
- `src/db/schema.ts` + `drizzle/0003_mind.sql` — five tables, additive only.
- `src/db/seed.ts` — one reading, two playbook entries (one retired) and one measured losing change, so `/weekly` renders on a fresh install.

---

## 2. Key decisions

1. **The budget is checked before the run and after every call.** `budgetRefusal` is pure and exported, so the daily cap, the lifetime cap and the exact boundary are all unit-tested; the second check is what stops a long run walking past the cap (BR6.1).
2. **The hard stop is checked between drafts, never inside a call.** A call already has its 45-second timeout; the 50-minute stop is the run's own budget, and what was queued before it stays queued.
3. **A dropped draft writes nothing but a count — except the two the owner must know about.** A prohibited area and a missing source each write one activity line naming the area or the claim's first words; everything else is counted in `refusedDrafts` (S36: never the offending text).
4. **The gate is chosen by deficit against its own best previous week**, with a strict `>` so an exact tie goes to the earlier gate in the funnel. Sales are measured first and alone can call a change worse.
5. **A revert is its own `plan_change` row.** The losing change keeps its history and the revert can be measured next week like any other change. Asking twice returns the row already waiting.
6. **Two ways back from a pause, one receipt.** The Weekly read's niche change and Settings' resume both clear the zero-sale counter, because otherwise the next Monday would count a fifth week and pause a machine the owner just restarted.
7. **The live model cannot be built by accident.** `createModelClient` throws on a known provider host unless `MODEL_LIVE=1`; every test passes a stub endpoint, and `tests/mind/model.test.ts` fails the suite if any test file in this unit turns the flag on.
8. **The mind tables are cleared by the seed's own reset.** The five tables joined u1's `TRUNCATE` list, so `freshDb()` is a fresh database for every unit and no test needs a private truce with the fixtures.

---

## 3. Test coverage

Real numbers from the final `npm run ci`:

| Suite | Result |
|---|---|
| `npx vitest run --coverage` | **47 files, 578 tests passed, 0 failed** |
| Statements | **91.75%** (8120/8850) |
| Branches | **77.49%** (1763/2275) — threshold 75 |
| Functions | **90.8%** (385/424) |
| Lines | **91.75%** — threshold 80 |
| `npx playwright test` (whole suite) | **36 passed** (7 weekly, 5 paused, 10 screens, 5 connection, 4 disconnected, 4 screen scans, 1 first-paint) |
| `npm run test:e2e` (inside `ci`) | **35 passed** |
| `npx tsc --noEmit`, `npx eslint .` | clean (0 errors, 0 warnings) |
| `npm run build` | clean; `/weekly` and both routes in the route table |

This unit's share: **151 tests in `tests/mind`** (run 16, drafts 20, sources 18, weekly 22, playbook 12, store 13, schema 11, stopLoss 11, budget 10, model 13, angle 6) plus **17 in `tests/api`** (run 6, plan-change 11) and **12 e2e**.

Coverage inside `foundation/mind`: `stopLoss.ts` 100% lines, `drafts.ts` 98.2%, `model/shapes.ts` 100%, `weekly.ts` 95.4%, `angle.ts` 95.5%, `image.ts` 92.2%, `playbook.ts` 89.4%, `run.ts` 87.1%, `store.ts` 85.9%. The thinnest file is `store.ts` at 55.9% branches, almost all of it the `catch` on each query — an unreachable failure path with PGlite in process.

**Tests written but not run: none.** Every test file in the manifest ran in the `ci` above.

### The guards were watched failing

Three mutations, one targeted run, then restored — each red at the guard it removed:

| Guard removed | Red, as expected |
|---|---|
| `run.ts`: the `pause.value.paused` half of the early refusal | `run.test.ts` → *refuses a paused workspace without calling the model*: `expected true to be false`; plus *records the angle…* and *writes one activity line per run* |
| `drafts.ts`: `needsImage` forced to `false` | `drafts.test.ts` → *stores the rendered image on the post* (`expected false to be true`), *drops a post whose image could not be made* (`expected 'ENQUEUE_FAILED' to be 'RENDER_FAILED'`), *accepts a post once the ceiling has room* |
| `stopLoss.ts`: the counter never resets on a sale | `stopLoss.test.ts` → *counts a week with no sale and resets on a sale*, *resets the counter on a week with a delivered sale*, *leaves the run refusing to start after the stop-loss fired* |

Nine tests, three files, three guards. Nothing was left mutated: the suite is green again in the numbers above.

---

## 4. Deviations

1. **Two compile errors were left on disk by the interrupted run, and fixing them was the first work of this pass.** `weekly.ts` imported `stopLossState` from `./store`, which never exported it (it lives in `./stopLoss`), and `api/plan-change/route.ts` took `PlanChangeRow` from `store`, which re-exports no types. Both are one-line import fixes; neither changes behaviour. `npx tsc --noEmit` was red before them and is clean after.
2. **`image.ts` lost its dead `planeFrom` helper.** It was unused, ESLint's only warning in the repository, and its loop cost coverage branches. Removing an unexported, uncalled function changes nothing else.
3. **`src/app/api/tick/route.ts` was touched** — one `ensureMindRegistered(registry())`, beside u2's `ensureVoiceRegistered`. Without it `hasJob(registry, 'run')` is false and the daily run can never start. Guarded per kind, so a test that registered its own stub keeps it.
4. **`src/app/api/settings/route.ts` was touched** — after `resume` succeeds, if the stop-loss counter is non-zero or fired, `resetOnOwnerResume` clears it. The screen the functional spec names is the Weekly read, but the app also has Settings' Resume; leaving the receipt armed there would pause the machine again on the next reading. Additive, and u1's own `/api/settings` suite stayed green.
5. **`src/middleware.ts` and `src/app/nav.tsx` were touched** — `/weekly` added to the protected prefixes and the matcher, and one nav link, so the screen is owner-only and reachable from every page.
6. **`src/db/seed.ts` gained dev fixtures and the five tables joined `reset()`.** `/weekly` reads a *stored* reading, so without a fixture it renders only its empty state and the e2e suite would have nothing to assert. The fixtures are guarded (`NODE_ENV !== 'test'`) so the unit tests build their own rows; joining `TRUNCATE` is what makes `freshDb()` fresh for the mind tables too. No u1 row changed.
7. **The pause summary's two choices both go to `/api/plan-change`, but only the revert is a queue item.** frontend-components.md says "queue items only" for that route; the functional spec describes the niche change as save → `resume()` → counter reset. The revert is a queue item and nothing applied; the niche change is the owner's own settings action, and the stop writes one activity line. Recorded because the two documents describe the same route at different levels of detail.
8. **`tests/api/settings.test.ts` (u1's) was not edited.** The seam this unit added to that route is proved from `tests/mind/stopLoss.test.ts` instead, which posts the real request.
9. **A disabled button is skipped by `Tab`, twice.** The pause screen's choices wait for their lines and the connection screen's Verify waits for a token, so both keyboard tests fill the field first. The rules are the form's, not the test's.
10. **The `paused` e2e spec puts the workspace back**, and restores the seeded niche, in `test.afterAll` as well as its last test: a failure skips the rest of a serial file, and the Weekly read's and the screens' specs must not inherit a paused machine or a changed niche. This was found by a red run (`headings[0]` was `paused`, and `screens.spec` would have read the wrong niche).

---

## 5. Built beyond what an upstream artifact asked for

| Item | Why it exists | Where it is recorded |
|---|---|---|
| `tests/mind/model.test.ts` and the no-live-model scan | Plan Step 13 asks CI to fail if a test constructs a live client. This is that guard, as a test rather than a shell grep: every provider host must throw, and no test file in `tests/mind` or `tests/api` may turn the flag on. | `ci.yml` step *No live model is ever constructed*, this file |
| `tests/mind/angle.test.ts` | `angle.ts` was at 52% lines — the "one basis" rule of Step 7 had no test. Six tests, one per branch. | this file, §3 |
| `tests/mind/budget.test.ts` as its own file | The plan lists a budget suite; it is pure and needs no database, so it runs in 2 ms and pins the exact cap boundary. | this file |
| The pause paragraph in `page.tsx` | The design says the pause summary states what was tried, what was spent and what got attention. `pauseParagraph` assembles those three from the counter, the stored reading and lifetime usage, with no new query and no new table. | `src/app/weekly/page.tsx` |
| The `stop` activity action | BR5's "records the owner's decision" had no verb in the chronicle. `stopped` with the owner's own line is the smallest honest addition. | `src/app/api/plan-change/route.ts`, `tests/api/plan-change.test.ts` |

---

## 6. A change inside u1 this unit needs, and did not make

**`queue_item` cannot store the basis of a draft.** C4's `EnqueueInput` carries
`playbookEntryId` or `testingNew` (and `enqueueSchema` refuses a draft that has
neither), but u1's `queue_item` table has no column for either, and `enqueue()`
does not write them. So the basis survives as far as the boundary and no further.

This unit does not read it back, so nothing is broken — but the owner cannot see
from a card whether a draft came from proven playbook evidence or from a stated
hypothesis, which is the audit trail BR2/the angle rule intends. The edits belong
in u1: a nullable `playbook_entry_id` and a `testing_new` boolean on `queue_item`,
written by `enqueue`, plus a migration.

Per the unit's hard rules this is **reported, not made**. The nearest honest
substitute is already recorded and tested: `run.angle_basis` carries the basis the
run drafted from (`playbook entry: the topic #invoices` or `testing something new:
…`), and `tests/mind/run.test.ts` asserts it.

---

## 7. The interrupted run: what was on disk, and what this pass added

**Found on disk and good, so kept:** all twelve `src/foundation/mind/` modules,
the five tables in `src/db/schema.ts`, and `drizzle/0003_mind.sql`. The design
work in those files — the budget, the drop order, the one-gate rule, the
synthetic JPEG encoder, the stop-loss with no `resume` — was reviewed while
writing the tests and is unchanged apart from the three fixes in Deviations 1–2.

**Broken on disk:** `weekly.ts` and `api/plan-change` did not compile (Deviation 1),
and the tick route never registered this unit, so the run could not start.

**Added in this pass:**

| Area | What |
|---|---|
| Migration | Already present; verified additive (five `CREATE TABLE`, seven indexes, one FK) and applied by the suite. |
| Routes | `api/run`, `api/plan-change`. |
| Screen | `/weekly`, the pause summary, the last-change card, the nav link, the middleware entry. |
| Tests | `tests/mind/*` (11 files + 2 fixtures + helpers), `tests/api/run.test.ts`, `tests/api/plan-change.test.ts`, `tests/e2e/weekly.spec.ts`, `tests/e2e/paused.spec.ts`. |
| Build config | `package.json` (`test:unit`, `test:e2e`), `ci.yml` (mind suite, no-live-model step, the two e2e specs). |
| Docs | `README.md` section, `traceability.json`, `source-manifest.json`, this file. |

**Not touched, by the unit's own rules:** `src/foundation/{queue,rules,clock,facts,chronicle,auth,workspace}`, u1's tables, and every existing test file.

---

## 8. What this unit deliberately does not do

Publishing (u2), making the product (u4), the dashboard count (u5). It drafts into
u1's queue, reads u1's facts, and reports into u1's chronicle. Nothing here can
publish, apply a plan change, resume a paused machine, or spend past either cap.

---

## Repair — review findings

The code review returned NOT-READY with four Major findings. Each fix below was
applied by the conductor after the repair worker's connection dropped twice, and
the whole suite was re-run on the result.

| # | Finding | Fix | Proving test | Red when removed |
|---|---|---|---|---|
| 1 | A listing's price and an affiliate URL were taken from the model (S32) | `price` removed from `listingDraftSchema`; the price comes from `PRICE_LADDER_PAISE` in `drafts.ts`, keyed by product kind. An affiliate URL must parse as `https`, is shown to the owner, and is never fetched anywhere in `mind/` | `tests/mind/drafts.test.ts` (ladder + unsafe-link drop), `tests/mind/sources.test.ts` (no fetch on a link draft) | a model price reaches the approved item; an `http` link is accepted |
| 2 | The mid-run cap path bypassed `trimToLimits` (BR1.1) | both the normal and the capped path now route through `trimToLimits`, and trimming records `defect` | `tests/mind/run.test.ts` › the capped path obeys the limits too | five posts queued instead of three, state `failed` |
| 3 | The shipped image store was the local directory | `imageStoreFromEnv()`: R2 in production, local only for test/dev; `registration.ts` uses it | `tests/mind/image.test.ts` (store factory) | the production context is built with the local store |
| 4 | The run lock was per-process | a `run_lease` row acquired and released in `finally`, with a TTL for a dead process | `tests/mind/run.test.ts` (concurrent `runOnce`: one runs, one skips) | two runs start from two callers |

**Verified after the repair:** `npx tsc --noEmit` clean, `npx eslint .` clean,
`npx vitest run tests/mind` **174 passed**, `npm run ci` green end to end —
**600 tests**, 35 e2e, lines **92.17%**, branches 77.61%, functions 91.76%.

**Documents aligned:** `nfr-design/security-design.md` §1 and §3 now record the
affiliate-URL exception and the code-owned price ladder, so the design and the
code say the same thing.

