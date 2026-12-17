# Logical Components — U4 Content

| Component | Responsibility |
|---|---|
| `contractsV1` | Shared canonical hashing for publish (C10), DM (C10), refund (C9) and other kinds; used by U4 and consumed by U5/U6 |
| `contentPlanner` | Creates/validates ContentPlan (objective, pillars, calendar, campaigns) and ContentItem drafts; disclosure rule |
| `localRenderer` | Built-in deterministic TypeScript renderer: PNG slides via zlib PNG encoder, animated GIF reel frames with timed text; no outbound call |
| `renderService` | RenderJob state machine through U2 Job runner; prefers Canva when healthy, falls back to local; stores output via U2 MediaStore; Gemini only via ProviderHub budget approval |
| `contentEvaluator` | Scores hook, relevance, brand, quality, CTA through ProviderHub stub seam; writes ContentEvaluation; gate before review |
| `reviewDesk` | Submit, edit, approve, reject, pause/resume hold, owner cross-project Approvals queue; transaction and audit |
| `approvalGate` | authorize and consume single-use 15-minute tuple-bound Authorization; APPROVAL_STALE / SCOPE_MISMATCH / NOT_ACTIVE / PROJECT_PAUSED; refund hash check |
| `contentRepo` | Project-scoped reads/writes for the seven U4 entities with tenancy guard |
| `contentRoutes` | Owner-only API for content plan/render/evaluate/submit, review queue/approve/edit/reject; strict Zod; no public action |

Rules they share: every record carries `projectId`; every approval/authorization transaction appends one audit entry; logs carry safe metadata only; no Instagram/payment/DM calls; no direct reads of other units' tables except through typed ports (U2 ProviderHub, U2 MediaStore, U3 CreativeBrief read-only port, U1 project lifecycle/audit).
