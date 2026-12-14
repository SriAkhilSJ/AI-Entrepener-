# Performance Requirements — u3-mind

Applies to the AI's own unit: the run, the drafts, the weekly read, and the money it spends. Numbers are budgets; a build that misses one is a defect.

**Sources:** `../functional-design/functional-spec.md` (§2 the run, §3 the weekly read, §4 the stop-loss) and `../functional-design/rules.md` (BR1–BR7).

## Traceability IDs

| Inception NFR | This unit's requirement IDs |
|---|---|
| NFR1.1 (no secret leaks) | S31–S40 in `security-requirements.md` |
| NFR2.1 (a failed action leaves nothing broken) | RL1–RL5 |
| NFR3.1 (the run's latency) | PF1–PF6 |
| NFR3.2 (the weekly read's latency) | PF7–PF8 |
| NFR3.3 (rate limits and platform calls) | TM1–TM2 |
| NFR4.1 (observability) | O1–O4 |
| NFR5.1 (accessibility) | Y1–Y3 |
| NFR6.1 (no recurring cost, bounded spend) | CO1–CO5 |
| NFR7.1 (retention) | D1–D3 |

## The run

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| PF1 | One nightly run, end to end | under 3 minutes | timed test with a stub model |
| PF2 | One model call | 45 s timeout, then the run records a failure | stub returning a hang |
| PF3 | The model's answer is parsed and shape-checked before anything is queued | every field validated, no partial draft | zod test with malformed answers |
| PF4 | Image rendering per post draft | under 4 s, under 2 MB, 1080×1350 | render benchmark |
| PF5 | The run must finish before 05:00, whatever happens | hard stop at 50 minutes, run recorded as failed with one sentence | clock test with a hung model |
| PF6 | A manual "Run now" behaves exactly like the nightly run | same limits, same budget checks | test comparing both paths |

## The weekly read

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| PF7 | Monday's analysis completes | under 20 s for 200 posts and 52 weeks of facts | seeded benchmark |
| PF8 | The Weekly read screen renders | under 3 s on mobile data, from stored data only | Lighthouse + e2e |

## Rate limits and platform calls

| ID | Requirement | Budget | How it is checked |
|---|---|---|---|
| TM1 | This unit makes no platform call itself | 0 calls | recorded-client test |
| TM2 | One weekly analysis per week, even if the clock fires many times | exactly 1 | test: five ticks in a week produce one analysis |

## Cost policy

| ID | Requirement | Check |
|---|---|---|
| CO1 | No paid service beyond the model API and the free tiers already used | the stack table |
| CO2 | The daily token cap is checked before the run and again after every model call; a run that would exceed it stops mid-way, keeps what it already queued, and is recorded as stopped with the reason | test: a run that would exceed the cap never starts; a long run stops mid-way |
| CO3 | The ₹500 lifetime cap is checked at **the same two points** — before the run and after every call — and reaching it stops the run exactly as the daily cap does | test with a usage summary at ₹499: the run stops after its first call, not after it finishes |
| CO4 | Every model call is metered and visible | usage fact per call, and the run's own count |
| CO5 | The cost of a run is estimated before it starts, generously | estimate ≥ measured on the last ten runs |

## Data retention

| ID | Requirement | Check |
|---|---|---|
| D1 | Every run, analysis, playbook entry and plan change is kept forever | query the oldest row after a year |
| D2 | A refused or dropped draft is kept as a count and a reason, not as text | schema check |
| D3 | A retired playbook entry is retained | test: retire, then read it back |

## Accessibility

| ID | Requirement | Check |
|---|---|---|
| Y1 | The Weekly read screen meets WCAG 2.1 AA | CI `axe` scan, keyboard pass |
| Y2 | The bottleneck is text and a table, never a colour-only chart | visual audit |
| Y3 | The pause summary's two choices are the only actions in that block, in reading order | keyboard pass |

## Observability

| ID | Requirement | Check |
|---|---|---|
| O1 | Every run writes exactly one activity line | seeded run, count lines |
| O2 | Every run states produced / nothing / defect / failed / missed in one sentence | review of the sentence table |
| O3 | Every refusal names its area or its missing source | refusal test |
| O4 | The owner never sees model vocabulary it cannot act on | review of every string |

## Reliability

| ID | Requirement | Check |
|---|---|---|
| RL1 | A failed model call leaves the queue untouched | test: model throws, queue unchanged |
| RL2 | A crash mid-run leaves no half-queued draft | transaction test: kill between drafts, nothing partially written |
| RL3 | A run cannot run twice concurrently | two ticks overlapping produce one run |
| RL4 | The pause is read before anything else, and a failed read counts as paused | test with a failing settings read |
| RL5 | The stop-loss counter counts each week once, even if the analysis is re-run | re-run test |
