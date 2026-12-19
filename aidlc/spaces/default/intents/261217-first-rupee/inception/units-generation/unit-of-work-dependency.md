# Units Generation — Dependency DAG

## Topology only

This document describes **what can depend on what** (technical dependencies between unit code, contracts and tests). It does not pick a build order or critical path; economic sequencing is decided later in Delivery Planning.

## Machine-readable edge block

```yaml
units:
  - name: u1-loop-skeleton
    kind: service
    depends_on: []
  - name: u2-foundation-security-console
    kind: service
    depends_on: []
  - name: u3-research-offer-studio
    kind: service
    depends_on: [u2-foundation-security-console]
  - name: u4-content-referral-approval
    kind: service
    depends_on: [u2-foundation-security-console, u3-research-offer-studio]
  - name: u5-instagram-publish-insights
    kind: service
    depends_on: [u2-foundation-security-console, u3-research-offer-studio, u4-content-referral-approval]
  - name: u6-commerce-referral-delivery-evidence
    kind: service
    depends_on: [u2-foundation-security-console, u3-research-offer-studio, u4-content-referral-approval, u5-instagram-publish-insights, u7-learning-playbook-suggestion-verdict]
  - name: u7-learning-playbook-suggestion-verdict
    kind: service
    depends_on: [u2-foundation-security-console, u3-research-offer-studio, u4-content-referral-approval, u5-instagram-publish-insights]
  - name: u8-daily-cycle-orchestrator
    kind: service
    depends_on: [u2-foundation-security-console, u4-content-referral-approval, u5-instagram-publish-insights, u7-learning-playbook-suggestion-verdict]
  - name: u9-scheduler-operations
    kind: service
    depends_on: [u2-foundation-security-console, u8-daily-cycle-orchestrator]
```

## Dependency DAG (directed edges: "A depends on B")

```mermaid
flowchart TD
    U1["U1 u1-loop-skeleton (skeleton slice)"]
    U2["U2 u2-foundation-security-console"]
    U3["U3 u3-research-offer-studio"]
    U4["U4 u4-content-referral-approval"]
    U5["U5 u5-instagram-publish-insights"]
    U6["U6 u6-commerce-referral-delivery-evidence"]
    U7["U7 u7-learning-playbook-suggestion-verdict"]
    U8["U8 u8-daily-cycle-orchestrator"]
    U9["U9 u9-scheduler-operations"]

    U3 --> U2
    U4 --> U2
    U4 --> U3
    U5 --> U2
    U5 --> U3
    U5 --> U4
    U6 --> U2
    U6 --> U3
    U6 --> U4
    U6 --> U5
    U6 --> U7
    U7 --> U2
    U7 --> U3
    U7 --> U4
    U7 --> U5
    U8 --> U2
    U8 --> U4
    U8 --> U5
    U8 --> U7
    U9 --> U2
    U9 --> U8
```

**Text fallback:** U1 has no edges. U2 has no edges. U3 depends on U2. U4 depends on U2 and U3. U5 depends on U2, U3 and U4. U6 depends on U2, U3, U4, U5 and U7. U7 depends on U2, U3, U4 and U5. U8 depends on U2, U4, U5 and U7. U9 depends on U2 and U8. The graph is acyclic. All unit names are lowercase path-segment identifiers matching their directories.

## Dependency justifications and integration points

| Dependent unit | Depends on | Exact shared interface / contract that justifies the edge | Integration style |
|---|---|---|---|
| U3 u3-research-offer-studio | U2 u2-foundation-security-console | Foundation `PermissionMode` check contract (internal research/offer actions), owner-session + audit + project scope boundary used by Research & Offer/Studio writes | typed module/service call + shared transaction/audit (`sync`) |
| U4 u4-content-referral-approval | U2 u2-foundation-security-console | Foundation `PermissionMode` check contract for drafting/self-evaluation; owner session/audit boundary | typed module/service call (`sync`) |
| U4 u4-content-referral-approval | U3 u3-research-offer-studio | Commerce Offer accepted-state read model/contract; proposals may queue only after offer acceptance (offer may stay Unpublished) | typed module/service call (`sync`) |
| U5 u5-instagram-publish-insights | U2 u2-foundation-security-console | Foundation `PermissionMode` check contract for insights; InstagramConnection/SecretRecord deletion contract on disconnect/revocation | typed module/service call (`sync`) |
| U5 u5-instagram-publish-insights | U3 u3-research-offer-studio | Commerce Offer accepted-state contract for pre-publish setup gate (offer may remain Unpublished) | typed module/service call (`sync`) |
| U5 u5-instagram-publish-insights | U4 u4-content-referral-approval | ContentStudio ApprovalGate/approved exact version+hash contract and ReferralCode contract carried into publication | typed module/service call + typed entity reference (`sync`) |
| U6 u6-commerce-referral-delivery-evidence | U2 u2-foundation-security-console | Foundation owner-session/audit/secret boundary + permission-check contract where applicable; provider webhook signature boundary | typed module/service call (`sync`) |
| U6 u6-commerce-referral-delivery-evidence | U3 u3-research-offer-studio | Commerce Offer Published state, individual owner publication approval, ProductFileVersion approved contract; checkout gate requires Published + approved file | shared Commerce module contracts (`sync`) |
| U6 u6-commerce-referral-delivery-evidence | U4 u4-content-referral-approval | ReferralCode contract (code → proposal → publication identity) used for validation/attribution | typed entity contract (`sync`) |
| U6 u6-commerce-referral-delivery-evidence | U5 u5-instagram-publish-insights | Publication contract (`publicationId`, `platformPostId`, referral code carried) for attribution to originating post | typed entity reference + fact contract (`sync`) |
| U6 u6-commerce-referral-delivery-evidence | U7 u7-learning-playbook-suggestion-verdict | U7-owned metrics/evidence fact-intake contract (Commerce→Learning direction per ADR-005/components.md): U6 enqueues evidence/metrics facts for the C7 metrics projection and playbook; U7 does not depend on or call U6; U6's Dashboard composition consumes U7's learning-summary/30-day-window DTO and U5's published-post DTO | typed intake contract (`sync`) + transactional outbox (`async`) |
| U7 u7-learning-playbook-suggestion-verdict | U2 u2-foundation-security-console | Foundation `PermissionMode` check contract for analysis/playbook updates; project scope/audit boundary | typed module/service call (`sync`) |
| U7 u7-learning-playbook-suggestion-verdict | U3 u3-research-offer-studio | Brain decision-record contract (`DecisionRecord` read model) used by weekly analysis and plan-change proposals | typed module/service call (`sync`) |
| U7 u7-learning-playbook-suggestion-verdict | U4 u4-content-referral-approval | ContentStudio ReviewDesk/plan-change interface for submitting plan-change proposals, plus the accepted-change contract (`AcceptedSuggestionChange`: accepted suggestion/change + evidence) that U4 applies to subsequent draft proposals (US7.1 AC7.1.2) | typed module/service call (`sync`) + typed change record |
| U7 u7-learning-playbook-suggestion-verdict | U5 u5-instagram-publish-insights | InsightSnapshot / insight-fact contract projected into metrics vault ("not yet measured" availability) | transactional outbox/fact contract (`async`/`event`) |
| U8 u8-daily-cycle-orchestrator | U2 u2-foundation-security-console | Foundation fail-closed cap/pause state read contract + permission-check contract; scheduler credential validation contract | typed module/service call (`sync`) |
| U8 u8-daily-cycle-orchestrator | U4 u4-content-referral-approval | ContentStudio drafting-allowance / rolling-7-day-limit contract (max 3 new post proposals) | typed module/service call (`sync`) |
| U8 u8-daily-cycle-orchestrator | U5 u5-instagram-publish-insights | InstagramChannel insights-collection contract (loop-published posts; insights permission check) | typed module/service call (`sync`) |
| U8 u8-daily-cycle-orchestrator | U7 u7-learning-playbook-suggestion-verdict | Learning suggestion-slot evaluation + 30-day verdict contract | typed module/service call (`sync`) |
| U9 u9-scheduler-operations | U2 u2-foundation-security-console | Foundation dedicated scheduler-credential validation/security boundary + middleware `PUBLIC_API` exemption contract that explicitly includes the new scheduler route `/api/daily-cycle/tick` (alongside `/api/webhooks/*`, `/api/instagram/tick`, `/api/commerce/tick`, `/api/learning/tick`) | route boundary + typed credential check (`sync`) |
| U9 u9-scheduler-operations | U8 u8-daily-cycle-orchestrator | `DailyCycleOrchestrator` execution entry point contract invoked by scheduler ingress | typed module/service call (`sync`) |

**U1 edges:** none. U1 has no `depends_on` and no dependents; its integration contracts/wiring, fixtures and contract tests are internal to U1's own slice and are not imported by later units. They are built against the existing u1–u9 component interfaces with stubbed external seams, so U1 does not require another unit's new code and no unit requires U1's code to build or pass its own tests. Later units deepen and replace skeleton seams independently without a dependency edge.

## Walking-skeleton integrated slice (U1)

- Fact-flow direction reconciliation: Commerce→Learning matches ADR-005/components.md. U6 depends on U7 for U7's fact-intake contract and enqueues evidence/metrics facts into U7; U7 does not call U6 and has no U7→U6 edge. U6 composes the Dashboard screen using U7's learning/window DTO, U5's published-post DTO and U2's caps/setup components/DTO, so no U6↔U7 cycle exists.
- `u1-loop-skeleton` has no dependencies and is declared first in the DAG, so it is the first dependency-resolved unit and the walking-skeleton integrated slice.
- It can run before later units because it wires the existing components end-to-end with stubbed external integrations (model provider, Instagram, Razorpay, scheduler) and provides U1-internal integration fixtures/contract tests. It proves the minimal happy path: setup/permission gate → offer acceptance → one content draft → self-evaluation → owner approval → publish with referral code → metrics → paid transaction/evidence path.
- It owns only integration contracts/wiring and U1-internal fixtures/contract tests (not imported by later units); domain implementations (full permission semantics, offer publication, product-file approval, content rules, Instagram publishing, commerce/evidence, learning/playbook, daily orchestrator, scheduler integration) belong to U2–U9, which later deepen/replace the skeleton seams independently.

## Parallel development opportunities

- Topology facts only: **U1 u1-loop-skeleton** has no dependency path to or from any other unit, so U1 may be developed concurrently with any other unit (each in its own copy of the project, passing its own tests with its dependencies and the project as it stands).
- **U2 u2-foundation-security-console** is the only other root; U3–U9 each have at least one dependency path through U2's contracts. Among U3–U9 the technical contract edges form one reachability chain (U3→U4→U5→U6→U7→U8→U9, with additional shortcut edges listed in the edge block), so there are no other unit pairs without a dependency path.
- These are technical topology facts only; no implementation order or critical path is nominated here. Delivery Planning chooses the economic path through this DAG.

## Integration mechanisms summary

- **Within the monolith:** existing typed module/service function calls between u1–u9 modules; shared PostgreSQL/PGlite transactions; existing U1 `withAudit` audit-in-transaction; U2 Runtime Ledger reserve/settle/release, ProviderHub, Job runner, MediaStore; U4 ReviewDesk/ApprovalGate contracts; U6 transactional fact outbox to U7 metrics projection.
- **External boundaries:** Instagram/Meta Graph API through U5 only; Razorpay through U6 only; model provider APIs through Runtime ProviderHub only; scheduler ingress via U9 route/integration with dedicated credential validated by Foundation (U2); webhooks verify provider signatures; no new network boundary or message broker inside the app.
- **Deployment:** all units are embedded in the single shared Next.js 15 monolith deployable on Render free web service (Vercel previews only); no separate worker, queue service or paid service.

## DAG validation

- 9 units declared; every `depends_on` target is a declared unit; no self-dependency; no cycles; unit names match the directories in `unit-of-work.md`; all kinds are valid (`service`).
