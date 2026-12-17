# Observability Design — U7 Learning

Derived from `nfr-requirements/observability-requirements.md` (NFR39.1–39.6), reliability NFR37.9/NFR37.10, and contracts C2/C7/C16.

## Structured log events (closed shapes)

Every log line is structured JSON carrying exactly the fields listed in NFR39.1–NFR39.6; no extra fields, no MetricFact payload, owner answer text, secrets, raw provider/webhook bodies or PII. Correlation fields: `projectId` (string), plus entity ids named by the event (`analysisId`, `planChangeId`, `experimentId`, `entryId`) and closed enums/counts.

- `learning.metric_fact`: `{ projectId: string, kind: "impression" | "reach" | "click" | "sale" | "spend" | "comment" | "dm", duplicate: boolean }` — no payload/factId content.
- `learning.weekly_analysis`: `{ projectId: string, analysisId: string, weekKey: string, state: "NotEnoughData" | "Ready", weakestGate: "reach" | "engagement" | "clicks" | "sales" | null, factsUsed: number, proposed: boolean }`.
- `learning.playbook`: `{ projectId: string, entryId: string, patternKey: string, state: "Active" | "Retired", confidence: "low" | "medium" | "high" }`.
- `learning.plan_change`: `{ projectId: string, planChangeId: string, scope: "offer" | "format" | "angle" | "niche", state: "Proposed" | "Approved" | "Applied" | "Succeeded" | "Failed" | "Inconclusive" | "Rejected" | "Superseded", attempt: number, reasonCode: LearningRefusalCode | null }` — `reasonCode` closed; pivot reason `pivot_after_failure` lives only in audit `details.reason`.
- `learning.experiment`: `{ projectId: string, experimentId: string, planChangeId: string, gate: "reach" | "engagement" | "clicks" | "sales", status: "Planned" | "Running" | "Succeeded" | "Failed" | "Inconclusive", resultValue: number | null, targetValue: number }`.
- `learning.owner_question`: `{ projectId: string, analysisId: string, weakestGate: "reach" | "engagement" | "clicks" | "sales" }`.
- `learning.owner_answered`: `{ projectId: string, analysisId: string }` (never answer text).

## Internal failure events (closed)

- `learning.job_failed`: `{ job: "learning_weekly_analysis", reasonCode: LearningRefusalCode }` — exact two-field shape, no free-text message, no PII/secrets.
- `learning.request_failed`: `{ route: "learning_tick" | "learning_owner_route", reasonCode: LearningRefusalCode }` — exact two-field shape; no free-text message; responses use closed coded refusal only, no stack/secret/PII.

`LearningRefusalCode` is exactly the 9-code set: `INVALID_INPUT`, `NOT_FOUND`, `CONFLICT`, `INVALID_STATE_TRANSITION`, `OWNER_INPUT_REQUIRED`, `APPROVAL_NOT_ACTIVE`, `APPROVAL_STALE`, `PROJECT_PAUSED`, `TICK_UNAUTHORIZED`. Every refusal/failure logs its `reasonCode` from this set; no alternate spellings or other-unit codes. Exact trigger-to-code mapping (aligned with NFR39.4):

| Code | Trigger |
|---|---|
| `INVALID_INPUT` | missing/malformed request body, bad field validation, metric payload bounds/forbidden key/numeric bound failure, malformed owner answer (>500 chars or blank), malformed tick body with valid token |
| `NOT_FOUND` | missing or foreign project, U3 DecisionRecord, U4 ReviewItem/Approval, or U7 fact/playbook/analysis/plan/experiment record |
| `CONFLICT` | active PlanChange (`Proposed|Approved|Applied`) exists, duplicate initial DecisionRecord attempt-1 proposal, same-week active guard, concurrent weekKey/experiment unique conflict |
| `INVALID_STATE_TRANSITION` | update attempt on terminal Experiment/PlanChange/PlaybookEntry/WeeklyAnalysis or illegal state edge |
| `OWNER_INPUT_REQUIRED` | proposal/pivot blocked because ownerInputRequired is true or three consecutive failed changes already occurred pending owner answer |
| `APPROVAL_NOT_ACTIVE` | ReviewItem not Approved or no Active Approval bound to reviewItemId |
| `APPROVAL_STALE` | ReviewItem/Approval version or contentHash mismatch, or Approval Invalidated |
| `PROJECT_PAUSED` | project lifecycle is Paused (checked via U1 project read on owner routes/propose/sync and mapped from U4 submitReviewItem PROJECT_PAUSED), no state change |
| `TICK_UNAUTHORIZED` | missing/empty/wrong X-Tick-Token on POST /api/learning/tick (HTTP 401, no job executed) |

## Audit trail (U1 C2 Chronicle.append exact input)

Every refusal/failure and every state change appends one U1 audit entry in the same transaction using the exact C2 input shape: `{ projectId: string | null, actor: "owner" | "system" | "worker", action: string, subjectKind: "learning_analysis" | "learning_plan_change" | "learning_experiment" | "learning_playbook" | "learning_request", subjectId: string, details: { reasonCode?: LearningRefusalCode, ...safe ids/enums/counts/hashes } }` — the U1 writer supplies `occurredAt` from the caller clock; `reasonCode` is inside `details`, not a top-level field. Closed audit actions: `learning.weekly_analysis`, `learning.plan_change`, `learning.experiment`, `learning.playbook`, `learning.owner_question`, `learning.owner_answered`, `learning.request_refused`. Details carry only safe ids/enums/counts/hashes (never PII, secrets, owner answer text or payload). Representative triggers: analysis created/updated (`subjectKind learning_analysis`, `subjectId analysisId`, details `{ weekKey, state, weakestGate, factsUsed, proposed }`); plan proposed/approved/applied/evaluated/rejected/superseded (`learning_plan_change`, `planChangeId`); experiment started/evaluated (`learning_experiment`, `experimentId`); playbook updated/retired (`learning_playbook`, `entryId`); owner question/answer (`learning_analysis`, details `{ weakestGate }` / `{}` without answer text); tick 401 uses `projectId: null`, `actor: "system"`, `action: "learning.request_refused"`, `subjectKind: "learning_request"`, `subjectId: "learning_tick"`, `details: { reasonCode: "TICK_UNAUTHORIZED" }` and never logs the supplied token.

## Operational visibility, SLIs and alerting

- **Owner `GET /api/learning/ops`:** project-scoped bounded summary `{ projectId, lastAnalysisWeekKey: string | null, lastAnalysisState: "NotEnoughData" | "Ready" | null, activePlanState: "Proposed" | "Approved" | "Applied" | "Succeeded" | "Failed" | "Inconclusive" | "Rejected" | "Superseded" | null, runningExperiments: number, ownerInputRequired: boolean, playbookActive: number, playbookRetired: number }` — exact shape, no PII/customer data. C16 `/api/health` and `/api/ready` carry no project/customer data and are unchanged.
- **SLI/SLO checks mapped to NFR35/36/37:** recordFact p95 <= 500 ms (replay <= 100 ms); readMetrics p95 <= 300 ms (empty <= 50 ms); weekly analysis p95 <= 3 s / 10 s cap; tick <= 20 projects / 45 s; duplicate fact/rerun/experiment produces 0 extra side effects; empty window returns `measured:false` / `NotEnoughData` with no proposal; approval mismatch refuses with no write; three-failure streak produces owner question and no fourth plan.
- **Alert thresholds (local structured logs/ops status; no paid dashboard):** any `learning.job_failed` or `learning.request_failed` occurrence; tick `TICK_UNAUTHORIZED` occurrence (security signal); `ownerInputRequired` true awaiting owner answer; due Running Experiment older than 10 days without evaluation; weekly analysis last run older than 8 days (missed schedule); active PlanChange proposed > 7 days without approval sync (owner visibility). Alert lines carry only the closed fields/counts above.
- **Verification:** log-shape tests assert exact field sets and absence of PII/secrets/owner answer/payload in logs and audit; ops route tests assert exact shape and C16 health no-project-data; refusal tests enumerate the 9-code set; C2 audit-shape tests assert subjectKind/subjectId and reasonCode inside details for every action.
