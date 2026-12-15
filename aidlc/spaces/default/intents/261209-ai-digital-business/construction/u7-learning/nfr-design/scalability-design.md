# Scalability Design — U7 Learning

Derived from `nfr-requirements/scalability-requirements.md` (NFR36.1–36.5) and tech-stack decisions NFR40.1/NFR40.5.

## Deployment shape

- One Next.js deployable + one Postgres database on the free host tier (no Redis, no separate queue, no object store, no paid analytics service). All state lives in Postgres; process memory holds no authoritative state. Scheduled work uses U2 job runner via U7-owned `POST /api/learning/tick` (maxDuration 60 s, <= 20 projects or 45 s elapsed per invocation, 10 s hard cap per project). Migration `0012_u7_learning.sql` adds only `learning_*` tables and indexes below.
- All owner list queries use cursor pagination (limit <= 50) ordered by indexed `(project_id, created_at/updated_at, id)`; no OFFSET scans.

## Data volumes, indexes and batch bounds

- **Metric facts and rollup (NFR36.1, up to 100,000 facts/project):** `learning_metric_fact` columns `(project_id, fact_id, kind, occurred_at, payload, recorded_at)` with unique `(project_id, fact_id)`, index `(project_id, occurred_at)` for window queries and max recorded-at in range; `learning_metric_daily` unique `(project_id, date, kind)` with `count`, `amount_minor`, `updated_at`; aggregation reads at most 7 days x 7 kinds rollup rows, never 100k facts.
- **Playbook and append-only evidence (NFR36.2, up to 1,000 entries/project):** `learning_playbook_entry` unique `(project_id, pattern_key)`, index `(project_id, state)`; bounded row fields only (no inline evidence array). `learning_playbook_evidence` append-only child table: unique `evidence_id`, `(project_id, playbook_entry_id, recorded_at)` index, one immutable row per evidence item, no cap/overflow so all evidence is retained forever; evidence page limit <= 50 cursor.
- **WeeklyAnalysis / PlanChange / Experiment history (NFR36.3, up to 10,000 each/project):** `learning_weekly_analysis` unique `(project_id, week_key)`, index `(project_id, created_at)`; `learning_plan_change` partial unique active on `(project_id) WHERE state IN ('Proposed','Approved','Applied')`, partial unique `(project_id, decision_id) WHERE attempt = 1`, unique `(project_id, review_item_id)`, index `(project_id, state)`, `(project_id, created_at)`; `learning_experiment` unique `plan_change_id`, index `(project_id, status)`, `(project_id, started_at)`. Lists are cursor/limit <= 50.
- **Tick batching and failure isolation (NFR36.4):** tick loads at most 20 Active projects in Assisted/Autonomous mode per invocation (ordered by project id cursor), runs each in isolated try/catch with 10 s hard cap, stops at 45 s elapsed, emits closed per-project log/audit; repeated ticks are idempotent because of unique `(project_id, week_key)`, active-plan partial unique and unique `experiment.plan_change_id`.
- **Projection rebuild (NFR36.5):** rebuild job/function reads facts in keyset batches <= 5,000 and upserts rollup aggregates per batch inside a transaction; explicit budget <= 2.5 s per 5,000-fact batch and <= 60 s for 100,000 facts; after rebuild `readMetrics` output is byte-identical and meets NFR35.2.
- **Bounded memory:** all list/ops queries use LIMIT; no unbounded fetch; evidence rows streamed/page-limited; payload size bounded at 4,096 bytes limits row growth.
