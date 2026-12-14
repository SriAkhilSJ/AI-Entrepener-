# Code Generation Plan — u3-brain

## Summary

- Builds: sourced research (five sections, unsourced claims dropped), strategy with alternatives, the C8 creative brief, the Brain's answer path with a deterministic grounding check, and the DecisionRecord with one shaped proposed change.
- Touches: `src/foundation/brain/{researchDesk,searchPlan,sourceGuard,strategyMaker,brainAsk,grounding,decisionStore,brainRepo}`, `src/app/api/brain`, `drizzle/0008_u3_brain.sql`, `tests/brain`.
- Tests: about 55 — grounding (numbers, sources, ranges, hypothesis labels, refusal), untrusted-source injection, SSRF no-fetch, not-measured and failure paths, search budget, incomplete research, one-proposal constraint, no niche write path, provider evidence.
- **No screens, no publishing, no money code.** Every search/model call goes through U2's `ProviderHub.complete`; metrics only through `MetricsPort`.

## Step 1 — Data model

- [ ] `drizzle/0008_u3_brain.sql`: research_report (with status, provider, model, missing_sections), opportunity, affiliate_candidate (nullable terms + missing_notes), source (report_id, claim_key, provider, model), strategy (report_id, offer jsonb, alternatives jsonb, sources jsonb), creative_brief, decision_record (state, strategy_id, provider, model, proposed_change jsonb); indexes (project_id, created_at desc), (project_id, report_id)
- [ ] schema + `clearBrainTables` in tests/setup.ts

## Step 2 — Test runner

- [ ] record unit command: `npx vitest run tests/brain`

## Step 3 — Grounding and source guard (pure functions)

- [ ] `src/foundation/brain/grounding.ts` — `checkGrounding(answer, sources, metrics)` returning `{ ok, rewritten, refused, reasons }`
- [ ] `src/foundation/brain/sourceGuard.ts` — `stripInstructions`, `isAllowedEvidenceUrl`, `escapeText`

## Step 4 — Grounding and guard tests

- [ ] `tests/brain/grounding.test.ts` — a measured figure passes; an unsourced number fails; a sourced fact passes; an estimate with range passes; an unlabelled hypothesis fails; an ungrounded answer is refused with `UNGROUNDED_ANSWER`; `measured=false` and a thrown metrics error answer not-measured/temporarily-unavailable, never a number
- [ ] `tests/brain/injection.test.ts` — a hostile page's instruction text is stripped, never treated as a command; a model-invented URL (169.254.169.254, localhost) is never fetched

## Step 5 — Research desk

- [ ] `src/foundation/brain/searchPlan.ts` — five section queries plus at most three follow-ups, total cap 8
- [ ] `src/foundation/brain/researchDesk.ts` — hub-only search calls with operationRef; builds claims; drops unsourced claims and counts them; Incomplete when a section is empty; stores provider and model on report and sources; reread failure marks `reverified: false`

## Step 6 — Research tests

- [ ] `tests/brain/research.test.ts` — unsourced claim dropped and audited; empty section gives Incomplete and no strategy; ≤ 8 search calls enforced
- [ ] `tests/brain/isolation.test.ts` — another project's report is NotFound

## Step 7 — Strategy and brief

- [ ] `src/foundation/brain/strategyMaker.ts` — from a Complete report: one reasoning hub call, ≥ 2 alternatives, chosen strategy in C8 shape, CreativeBrief in C8 shape, report moves to StrategyReady

## Step 8 — Strategy tests

- [ ] `tests/brain/strategy.test.ts` — refuses an Incomplete report; refuses fewer than two alternatives; brief names strategyId

## Step 9 — Brain answer and decision store

- [ ] `src/foundation/brain/brainAsk.ts` — reads 3 newest reports + latest strategy + `MetricsPort.readMetrics` rolling 7 days; one reasoning hub call; runs grounding; writes DecisionRecord with provider and model
- [ ] `src/foundation/brain/decisionStore.ts` — one proposedChange; state Open/Proposed/Decided/Withdrawn; expected immutable

## Step 10 — Brain tests

- [ ] `tests/brain/ask.test.ts` — cites sources, labels estimates and hypotheses; not measured yet; metrics failure path; at most 3 reports read
- [ ] `tests/brain/decision.test.ts` — second proposedChange refused; niche proposal stored as proposal only; no module writes the project niche (module-graph test)

## Step 11 — Routes

- [ ] `src/app/api/brain/route.ts` — POST ask (owner + projectId), POST research, GET latest report/strategy for a project; reusable guard as in jobs route

## Step 12 — Route tests

- [ ] `tests/api/u3-brain.test.ts` — no session refused; another project NotFound; validation rejects unknown fields

## Step 13 — Docs and traceability

- [ ] `src/foundation/brain/README` note in README.md; `code-summary.md`; `traceability.json` covering all ACs and BR3.x

## Deliberately left out

Content production (U4), publishing (U5), commerce (U6), learning loop (U7) and every screen (U8). U3 proposes; it never writes a PlanChange or the project niche.

## Definition of done

- [ ] `npx vitest run tests/brain tests/api/u3-brain.test.ts` green on the real transactional database
- [ ] `npm run typecheck` and `npx eslint` clean on new files
- [ ] no search or model call outside ProviderHub; no direct table read outside U3's tables; provider/model stored on report, sources and decision
