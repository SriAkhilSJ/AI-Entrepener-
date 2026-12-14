# Code Summary — u3-brain

**Stage:** code-generation · **Unit:** u3-brain · **Date:** 2026-12-14 · **Version:** 1

Methodology: **test-after** (team contract), scope `mvp`, strategy `standard`. Each layer was implemented and then its tests were written and run against the real in-process Postgres (PGlite). No screens and no browser tests: this unit ships no screen. No live search, model or metrics call is made in any test; the provider hub and metrics port are stubbed at the seam.

---

## 1. Files created / modified

### Data model and migration

| File | What it holds |
|---|---|
| `src/foundation/db/u3-schema.ts` | The seven records: `research_report`, `opportunity`, `affiliate_candidate`, `source`, `strategy`, `creative_brief`, `decision_record`, plus enums, checks, indexes and shared types. |
| `drizzle/0008_u3_brain.sql` | Additive migration: three enums, seven tables, checks, foreign keys, indexes, the `research_report_provider_set_once` BEFORE UPDATE trigger, and the `decision_record_guard_trigger` (expected immutable, one proposed change). |
| `drizzle/meta/_journal.json` | Journal entry for `0008_u3_brain`. |
| `src/db/schema.ts`, `src/foundation/db/schema.ts` | U3 tables/enums wired the same way U2 is wired. |
| `tests/setup.ts` | `clearBrainTables(db)` added and called from `freshDb`; unit command recorded. |

Database-enforced invariants:
- `research_report.provider` / `model` are both null or both non-blank, set once from the first successful search call; a later change or clear is refused by the BEFORE UPDATE trigger and by `setReportProvider`.
- `incomplete` requires at least one `missing_sections` entry and a non-blank `failure_reason`; any non-Incomplete status requires `missing_sections = []` and `failure_reason IS NULL`; `missing_sections` only accepts the five section names.
- `strategy` requires at least two alternatives with trade-offs and at least one source, offer in C8 shape; `strategy.report_id` and `creative_brief.strategy_id` are unique.
- `decision_record` refuses a changed `expected` and a second/replaced/cleared `proposedChange`; a proposed change shape must have the exact scope/niche invariant. The non-blank `actual`/`evaluation` requirement for `Decided` is enforced by `decisionStore.recordDecisionOutcome` (repository-enforced, not a database check).

### Repository and pure guards

| File | Responsibility |
|---|---|
| `src/foundation/brain/brainRepo.ts` | `createReport` starts Running with clean provenance; `recordSearchCall` locks the report, upserts `{provider, model, searches}` in `contributors` in first-use order, sets `provider`/`model` only from the first successful call; `setReportProvider` refuses overwrites; `finishReport` writes Complete/Incomplete with field validation; project-scoped `getReport` / `requireReport` / `listReports`. |
| `src/foundation/brain/sourceGuard.ts` | `stripInstructions` drops directive-looking lines, keeping evidence text; `isAllowedEvidenceUrl` blocks localhost/private/metadata/credentialed URLs and non-http(s); `escapeText` escapes stored text for render. U3 never fetches a URL itself. |
| `src/foundation/brain/grounding.ts` | Pure `checkGrounding(answer, sources, metrics)`: measured numbers must come from metrics or a source-cited sentence; estimates need a range and assumptions; hypotheses need a label; failing sentences are dropped and an empty result refuses with `UNGROUNDED_ANSWER`; `measured=false` answers not measured yet; a metrics failure answers temporarily unavailable, never a number. |

### Research, strategy and Brain answer

| File | Responsibility |
|---|---|
| `src/foundation/brain/searchPlan.ts` | Five base section queries plus up to three follow-ups, hard cap 8 search calls. |
| `src/foundation/brain/researchDesk.ts` | Hub-only search calls with `operationRef`; creates the Running report before the first search; strips/validates source text; drops and counts unsourced claims and appends audit; stores opportunities, affiliate candidates (nullable terms + `missingNotes`, required `sourceUrl`), and Sources carrying the call's provider/model; marks a failed reread `reverified: false` while keeping its claim and `accessedAt`; finishes Complete with five non-empty sections or Incomplete with exact `missingSections` and non-empty `failureReason` (empty section, budget exhausted, all searches failed). |
| `src/foundation/brain/strategyMaker.ts` | One reasoning hub call from a Complete report; validates >=2 alternatives with trade-offs; stores the C8 strategy and C8 creative brief (naming `strategyId`); uses only fetched source URLs; moves the report to `StrategyReady`; `latestStrategy`. |
| `src/foundation/brain/metricsPort.ts` | C7 `MetricsPort` / `MetricsView` types plus the default `unmeasuredMetricsPort` returning `measured: false` until U7 implements the reader. |
| `src/foundation/brain/brainAsk.ts` | Reads at most three newest reports, latest strategy and one rolling 7-day `readMetrics` call with a 5 s timeout; one reasoning hub call; deterministic grounding before return; audits `brain.answer_refused` with `UNGROUNDED_ANSWER` and no DecisionRecord on refusal; records provider/model on the DecisionRecord for a returned answer; logs only safe metadata. |
| `src/foundation/brain/decisionStore.ts` | `createDecision`, `attachProposedChange`, `recordDecisionOutcome`, `withdrawDecision`, project-scoped reads; validates the exact proposedChange shape and `isNicheChange` invariant; refuses a second proposal, changed expected, invalid transitions; niche proposal is data only. |
| `src/foundation/brain/runtime.ts` | Route dependency seam (real hub factory or test stub, metrics port, clock). |
| `src/app/api/brain/route.ts` | POST action `research` or `ask` (strict Zod discriminated union, owner session + same-origin write + project ownership); GET latest report and strategy; another owner/project is `NOT_FOUND`; `UNGROUNDED_ANSWER` returns 422. |

### Tests

| File | Tests | Covers |
|---|---|---|
| `tests/brain/schema.test.ts` | 12 | tables, columns, indexes, incomplete/complete constraints, provider/model immutability trigger, strategy/brief/decision guards |
| `tests/brain/grounding.test.ts` | 12 | measured numbers, sourced facts, estimate ranges, estimate assumptions, unlabelled hypotheses, refusal, not-measured/unavailable paths |
| `tests/brain/injection.test.ts` | 7 | stripInstructions, SSRF URLs (localhost, metadata, private), escaping |
| `tests/brain/research.test.ts` | 12 | unsourced drop + audit, search plan/budget, incomplete persistence (empty/budget/all-failed), multi-provider contributors + immutable pair, reread reverified false, sanitized source and affiliate terms, missing/malformed accessedAt drop, stale Running recovery, repeated-claim dedup, candidate/opportunity directive stripping |
| `tests/brain/isolation.test.ts` | 1 | another project's report/strategy/source is NOT_FOUND |
| `tests/brain/strategy.test.ts` | 5 | incomplete refused, <2 alternatives refused, brief names strategyId, C8 shape, fetched-sources-only |
| `tests/brain/ask.test.ts` | 7 | grounded citation/labels, refusal + audit, not measured, metrics throw/timeout, <=3 reports + 7-day range, planted-key/prompt/answer log leak |
| `tests/brain/decision.test.ts` | 7 | create/read/isolation, one proposed change (repo + direct SQL), niche proposal only, shape validation, transitions + expected immutable, direct creation as Decided/Withdrawn refused, module-graph no niche/PlanChange write |
| `tests/brain/nfr-verification.test.ts` | 13 | timing NFR11.1-11.5, 50-report/50-source scalability NFR12.1-12.2, tech constraints NFR14.1-14.5, structured log-shape NFR16.1-16.5 |
| `tests/api/u3-brain.test.ts` | 6 | no session 401, unknown-field validation, other owner/project 404/isolation, research + GET, ask + decision + GET, route logger wiring for research.run/brain.answer |
| `tests/brain/helpers.ts` | fixture | stub hub seam and complete research/strategy fixtures |

Unit run: `npx vitest run tests/brain tests/api/u3-brain.test.ts` — **10 files, 82 tests passed**.

## 2. Key implementation decisions

- **Provenance is enforced in the database, not just convention:** the `research_report_provider_set_once` trigger allows the first null-to-pair set and refuses any later change or clear; the repository adds a matching `PROVIDER_IMMUTABLE` refusal. `contributors` keeps every distinct provider/model pair in first-use order with its search count.
- **Incomplete reports are honest and queryable:** `missingSections` and `failureReason` are required by DB checks and repository validation for Incomplete; non-Incomplete reports must carry empty/null; strategy creation refuses anything but Complete.
- **Grounding is deterministic and pure:** `checkGrounding` does no I/O, accepts measured metric numbers, source-referenced numbers, estimate ranges with stated assumptions and labelled hypotheses; rewrites by dropping failing sentences; refuses when nothing grounded remains.
- **Observability events match the design:** `research.run`, `research.claim_dropped`, `brain.answer` and `brain.answer_refused` carry the designed safe fields (provider, model, counts, durationMs, costActualMinor) and never prompt, answer or claim text; the route wires the shared logger into both paths. A stale Running report older than one hour is recovered to Incomplete on the next run; repeated claims are deduplicated; candidate URLs and opportunity evidence pass the same untrusted-text guards.
- **Untrusted source text is data:** `stripInstructions` removes directive-looking lines from claims, titles and excerpts; `isAllowedEvidenceUrl` refuses metadata/private/local hosts; U3 never fetches a URL itself, so an injected URL cannot cause outbound traffic; stored text is escaped at render.
- **Metrics are port-only:** `MetricsPort` matches C7 exactly; default port returns `measured: false`; no U3 module reads `InsightSnapshot`, `Publication`, `Sale` or `Ledger`. U2 did not yet ship the C7 reader, so the types live in `src/foundation/brain/metricsPort.ts` for U7 to implement.
- **Decision records keep expected before actual:** the DB trigger and repository keep `expected` immutable and allow at most one `proposedChange`; niche is a proposal only; a module-graph test asserts no U3 module imports the project repo for writing the niche or imports PlanChange writers.
- **Route shape:** one `/api/brain` route with strict Zod discriminated union on `action` (`research` | `ask`) for POST and GET latest report/strategy; no session is refused before DB access.

## 3. Deviations from the plan

- The plan Step 13 mentions a "`src/foundation/brain/README` note in README.md"; the root `README.md` gained a U3 section, and no separate `src/foundation/brain/README` file was created (kept the note in the existing README to avoid a stray new file).
- `Source.reverified` (boolean, default true) was added to the entity definition and migration to satisfy the plan's "reread failure marks `reverified: false`" requirement; the original entity table did not list the column.
- `decision_record_guard_trigger` was added to the migration to enforce expected immutability and one-proposed-change at the DB boundary as well as the repository (the plan named the repository invariant).
- `MetricsPort` C7 types were defined in U3 because U2 code did not ship them yet.
- `brainRepo.ts` covers report/provenance operations; source/strategy/brief/decision persistence lives in the modules that own them (`researchDesk`, `strategyMaker`, `decisionStore`) rather than all in `brainRepo.ts`.

## 4. Tests written but not executed in this stage

None. All 82 unit/route tests were run and passed; `npm run typecheck` and `npx eslint` on new/modified files are clean. The full project coverage floor and build are verified by the unit checkpoint command (`npm run typecheck && npm run lint && npm run test:coverage && npm run build`) at Build and Test.
