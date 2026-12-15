# Monitoring Design — U7 Learning

Derived from `nfr-design/observability-design.md`, `security-design.md`, `reliability-design.md`, `performance-design.md`, `scalability-design.md`, `logical-components.md`, `functional-design/functional-spec.md` and `inception/contract-design/contract-summary.md` (C2, C7, C9, C13, C16).

## Metrics & KPIs

| Metric | Source | Threshold | Why it matters |
|---|---|---|---|
| MetricFact write latency p95 | `learning.metric_fact` log / timing | > 500 ms (NFR35.1); duplicate replay > 100 ms | idempotent insert/rollup transaction or index regression |
| readMetrics latency p95 | owner route / timing | > 300 ms (NFR35.2); empty > 50 ms | rollup/index query regression or missing short-circuit |
| Weekly analysis duration | `learning.weekly_analysis` / timing | > 3 s p95 or hitting 10 s per-project cap (NFR35.3) | fact/playbook/decision query or atomic proposal overhead regression |
| Tick batch usage | tick route log/counters | processed > 20 projects or elapsed >= 45 s or maxDuration 60 s approached | batch bound or slow project; remaining projects deferred |
| PlanChange proposal/sync latency p95 | `learning.plan_change` / timing | > 500 ms (NFR35.4) | U3/U4/U1 port or transaction regression |
| Owner route latency p95 | route log / timing | > 500 ms (NFR35.5) | validation/query regression |
| `learning.metric_fact` duplicate count | structured log | sustained duplicates vs unique facts | replay/bug producing repeated factIds; idempotency holding |
| `learning.weekly_analysis` state | structured log / `learning_weekly_analysis` row | NotEnoughData on active project with expected data; last run older than 8 days | no data yet (honest) or missed tick schedule |
| weakest-gate/funnel mix | structured log `learning.weekly_analysis` | sudden gate change without data change; factsUsed = 0 while state Ready | arithmetic/data freshness defect |
| `learning.plan_change` state transitions/refusals | structured log / audit | proposal stuck Proposed > 7 days; unexpected Rejected/Superseded/refusal bursts | owner approval pending or binding/guard defect |
| `learning.experiment` due-running age | `learning_experiment` / log | Running Experiment started > 10 days ago still unevaluated | evaluation not happening because NotEnoughData or missed weekly run |
| owner question pending | `learning.weekly_analysis.ownerInputRequired` / log | any `ownerInputRequired=true` unanswered | three failed changes; owner decision needed before next pivot |
| playbook active/retired counts and confidence | `learning.playbook` / ops | retired count grows unexpectedly; confidence change without evidence | evidence/confidence regression or retire misuse |
| refusal/failure log rates | `learning.job_failed` / `learning.request_failed` / closed code logs | any `TICK_UNAUTHORIZED`, `APPROVAL_STALE`, `APPROVAL_NOT_ACTIVE`, `PROJECT_PAUSED`, `CONFLICT` burst | auth abuse/misconfig or approval/guard defect |
| `/api/ready` non-200 | uptime monitor / health | any | shared DB/store outage; shared readiness alert |

## Alerts

| Alert | Condition | Severity | Routes to |
|---|---|---|---|
| Tick auth failure | any `TICK_UNAUTHORIZED` on `POST /api/learning/tick` (audit `learning.request_refused` portfolio entry actor system subjectKind learning_request subjectId learning_tick details `{reasonCode:"TICK_UNAUTHORIZED"}`) | High (security) | U1 audit page portfolio entries + `npm run ops -- status` + owner daily audit review |
| Weekly analysis overdue/failed | no `learning.weekly_analysis` for an Active Assisted/Autonomous project in > 8 days, or any `learning.job_failed` with job `learning_weekly_analysis` | Medium | `npm run ops -- status` + U8 owner console learning panel + audit |
| Owner input required | any WeeklyAnalysis `ownerInputRequired=true` with no ownerAnswer (after 3 failed changes) | High (needs owner) | U8 owner learning panel + `npm run ops -- status`; no fourth PlanChange auto-proposed |
| Experiment overdue | Running Experiment `startedAt` > 10 days without evaluation | Medium | U8 owner learning panel + `npm run ops -- status`; inspect NotEnoughData/facts flow |
| PlanChange awaiting approval | Proposed PlanChange older than 7 days without sync | Low/Medium | U8 owner console review/learning panel; owner approval pending |
| Approval binding refusals | repeated `APPROVAL_STALE`/`APPROVAL_NOT_ACTIVE`/`PROJECT_PAUSED` | Medium | U8 owner console + U1 audit; verify U4 binding and project state |
| Metrics/rollup anomaly | duplicate fact spike, `readMetrics` latency budget breach, projection rebuild > 60 s | Medium | `npm run ops -- status` + U8 owner learning panel; verify C7 port wiring/indexes |
| DB/store unhappy | `StoreUnavailable` on U7 read/write or `/api/ready` non-200 | High | `/api/ready` non-200 consumed by free uptime monitor + U2/U9 shared readiness alert + `npm run ops -- status` |

## SLIs / SLOs

| SLI | SLO target | Measurement window |
|---|---|---|
| Learning API visible status | return visible status within 60 s; owner routes p95 <= 500 ms, tick within maxDuration 60 s / 45 s budget | 7-day rolling on free host (warm; cold starts reported separately) |
| C7 metrics projection idempotency | 0 duplicate facts/rollup increments on replay/concurrent duplicate; empty range returns measured:false with asOf; rebuild identical | continuous (every test/deploy) |
| Weekly analysis honesty/idempotency | NotEnoughData week proposes no change and creates no experiment; rerun returns stored analysis unchanged; weakest-gate/pattern deterministic with no paid model call | continuous |
| Approval-bound change safety | 0 PlanChanges applied without exact U4 Approved ReviewItem + Active Approval tuple; 0 niche changes outside U1 applyApprovedNicheChange; U7 never approves/mints Authorization | continuous |
| Failure pivot discipline | exactly one change per failed experiment (offer->format->angle->offer); never auto-niche; after 3 failed changes owner question set and no 4th PlanChange | continuous |
| Playbook durability | 0 deleted/edited evidence rows; retired entries and evidence retained forever; confidence deterministic by S/N/net | continuous |
| Autonomy boundary | Advisory scheduled auto-run count = 0; every PlanChange is a U4 ReviewItem in all modes; no public publish/send/sell/charge action in U7 | continuous |
| Project isolation and privacy | 0 cross-project reads/writes; 0 PII/secrets/owner-answer/payload in logs/audit/responses; 0 paid provider calls in analysis | continuous |

## Logs & Tracing

- Structured JSON logs via the shared logger with exact closed events from `observability-design.md`: `learning.metric_fact`, `learning.weekly_analysis`, `learning.playbook`, `learning.plan_change`, `learning.experiment`, `learning.owner_question`, `learning.owner_answered`; internal failure events `learning.job_failed` `{job:"learning_weekly_analysis", reasonCode}` and `learning.request_failed` `{route:"learning_tick"|"learning_owner_route", reasonCode}`. Every event carries exactly its listed fields/types and no extra free-text fields; no MetricFact payload, owner answer text, secrets, raw provider/webhook bodies or PII.
- Correlation: `projectId` string plus entity ids named by the event (`analysisId`, `planChangeId`, `experimentId`, `entryId`) and closed enum/count fields (`weekKey`, `weakestGate`, `scope`, `state`, `attempt`, `gate`, `status`, `resultValue`, `targetValue`, `kind`, `duplicate`, `factsUsed`, `proposed`, confidence, counts). No distributed tracing backend on free tier — structured correlation fields suffice.
- Audit: every refusal/failure and state change appends one U1 audit entry via exact C2 `Chronicle.append` input `{ projectId: string | null, actor: "owner" | "system" | "worker", action, subjectKind: "learning_analysis" | "learning_plan_change" | "learning_experiment" | "learning_playbook" | "learning_request", subjectId, details: { reasonCode?: LearningRefusalCode, ...safe ids/enums/counts/hashes } }` in the same transaction; `reasonCode` inside `details`; writer supplies `occurredAt` from caller clock. Closed audit actions: `learning.weekly_analysis`, `learning.plan_change`, `learning.experiment`, `learning.playbook`, `learning.owner_question`, `learning.owner_answered`, `learning.request_refused`. Closed 9-code set: `INVALID_INPUT`, `NOT_FOUND`, `CONFLICT`, `INVALID_STATE_TRANSITION`, `OWNER_INPUT_REQUIRED`, `APPROVAL_NOT_ACTIVE`, `APPROVAL_STALE`, `PROJECT_PAUSED`, `TICK_UNAUTHORIZED`; the normative trigger-to-code map is the table in `nfr-design/observability-design.md > Internal failure events (closed)` (INVALID_INPUT input/payload/answer/tick-body validation; NOT_FOUND missing/foreign project/DecisionRecord/ReviewItem/Approval/record; CONFLICT active plan/duplicate initial decision/concurrent weekKey or experiment conflict; INVALID_STATE_TRANSITION terminal/illegal state update; OWNER_INPUT_REQUIRED ownerInputRequired or three failed changes; APPROVAL_NOT_ACTIVE ReviewItem not Approved/no Active Approval; APPROVAL_STALE version/contentHash mismatch/Invalidated; PROJECT_PAUSED project lifecycle Paused; TICK_UNAUTHORIZED missing/wrong X-Tick-Token 401). Tick 401 uses `projectId:null`, `actor:"system"`, `action:"learning.request_refused"`, `subjectKind:"learning_request"`, `subjectId:"learning_tick"`, `details:{reasonCode:"TICK_UNAUTHORIZED"}` and never logs the supplied token. Audit details carry only safe ids/enums/counts/hashes (no PII, secrets, owner answer text, payload).
- Surfaces: authenticated owner `GET /api/learning/ops` exact shape `{ projectId, lastAnalysisWeekKey: string|null, lastAnalysisState: "NotEnoughData"|"Ready"|null, activePlanState: PlanChangeState|null, runningExperiments: number, ownerInputRequired: boolean, playbookActive: number, playbookRetired: number }`; existing structured logs, U1 audit page, U8 owner learning panel (Bolt 8), `npm run ops -- status`, free uptime monitor on `/api/ready`; no new paid dashboard.
- C16 readiness: `/api/health` and `/api/ready` expose only generic liveness/version and generic checks; no U7 project data, counts, analysis state or error detail.
