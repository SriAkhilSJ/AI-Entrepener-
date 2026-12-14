# Performance Design — u3-mind

**Sources:** `../functional-design/functional-spec.md` §2–§4, `../functional-design/rules.md` BR1–BR7, `nfr-requirements/performance-requirements.md`.

## Traceability IDs

| Inception NFR | Where this design answers it |
|---|---|
| NFR1.1 | `security-design.md` §1–§3 |
| NFR2.1 | §4 (a run that cannot half-write) |
| NFR3.1 | §1 (the run's budget) |
| NFR3.2 | §2 (the weekly read) |
| NFR3.3 | §3 (one analysis a week) |
| NFR4.1 | §5 (what a run logs) |
| NFR5.1 | §2 (the screen is text-first) |
| NFR6.1 | §1 (the spend ceiling) |
| NFR7.1 | §6 (retention) |

## 1. The run's budget

| Stage | Bound | Mechanism |
|---|---|---|
| pause + budget check | 100 ms | two reads, no model call |
| facts read | 1 s | u1's `factsSince`, indexed |
| one model call | 45 s | `AbortSignal.timeout(45_000)` |
| image render per post draft | 4 s | in-process SVG → JPEG |
| the whole run | 3 min typical, **50 min hard stop** | a monotonic deadline checked between steps; when it passes, the run ends `failed` with one sentence and keeps what is already queued |
| after every call | cap re-check | the token and rupee counters are compared to both caps after each response |

**Why the hard stop exists.** The 05:00 promise is the product's promise. A model that hangs must not be able to hold it. The deadline is checked between drafts, not inside a call, because a call already has its own timeout.

**Sequential, not parallel.** Drafts are generated one at a time. Parallel calls would multiply the peak spend and make the meter guess.

## 2. The weekly read

The analysis is computed from stored facts, in one pass, with no model call for the numbers:

| Step | Cost |
|---|---|
| read 52 weeks of aggregates | under 200 ms, indexed by week |
| compute gates and pick one bottleneck | microseconds |
| ask the model for one explanatory sentence | 45 s timeout, and optional: if it fails, the analysis is still produced with a plain sentence assembled from the numbers |

**The numbers never depend on the model.** A model failure degrades the prose, never the reading. That is also why the screen can render in 3 s: it reads a stored analysis.

## 3. One analysis a week

The analysis is keyed by `weekStart`. A second attempt for a week that already has one returns the stored analysis, not a new one (TM2). Re-running it is a deliberate owner action, and even then it updates rather than duplicates.

## 4. A run that cannot half-write

Each draft is enqueued through C4 in its own call, and the run record is written last. So:

- a crash mid-run leaves the drafts already queued and a run stuck in `running`;
- the next tick's reconciliation marks a `running` run older than the hard stop as `failed` with "the run stopped before it finished";
- no draft is ever partially written, because `enqueue` is one transaction.

## 5. What a run logs

| Event | Fields | Never |
|---|---|---|
| `run.started` | runId, trigger, angle basis | the prompt |
| `run.finished` | runId, state, counts, tokens, durationMs | draft text |
| `run.refused` | runId, area or missing source | the offending text |
| `model.call` | provider, latencyMs, promptTokens, completionTokens, estimatedPaise | request and response bodies |

## 6. Retention

Runs, analyses, playbook entries and plan changes are kept forever. A dropped draft is kept as a count and a reason, not as text — the text was wrong, and keeping it serves nobody but an attacker with a database dump.
