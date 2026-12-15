# Scalability Requirements — U7 Learning

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR36.1 | MetricFact volume | up to 100,000 facts per project; unique `(project_id, fact_id)` for O(1) idempotency; index `(project_id, occurred_at)` for rolling-window reads; `learning_metric_daily` unique `(project_id, date, kind)` keeps aggregation O(days) not O(facts); 100k rows do not breach NFR35.1/NFR35.2 | 100k-row fixture and index-plan test |
| NFR36.2 | Playbook growth | up to 1,000 PlaybookEntry rows per project; unique `(project_id, pattern_key)`; evidence append-only per experiment/analysis outcome with bounded single-row size; list route cursor/limit <= 50 without OFFSET scan | fixture and pagination test |
| NFR36.3 | WeeklyAnalysis/PlanChange/Experiment history | up to 10,000 weekly analyses, 10,000 plan changes and 10,000 experiments per project over years; unique `(project_id, week_key)`; partial unique active plan on `(project_id)` where state in `Proposed|Approved|Applied`; unique `experiment.plan_change_id`; project-scoped `(project_id, created_at)` indexes for cursor lists | fixture/index-plan test |
| NFR36.4 | Tick batching | `POST /api/learning/tick` processes <= 20 Active projects or 45 s elapsed per invocation; a project failure is isolated (remaining projects still run); repeated ticks do not duplicate same-week analysis/plan/experiment | bounded-batch and failure-isolation tests |
| NFR36.5 | Derived projection rebuild | rebuilding `learning_metric_daily` from `learning_metric_fact` in batches <= 5,000 facts stays within NFR35.1/35.2 test budgets for up to 100,000 facts and produces identical `readMetrics` output | rebuild equivalence timing test |
