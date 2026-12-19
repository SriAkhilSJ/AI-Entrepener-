# Delivery Planning — Questions

## Sources

- [requirements] `inception/requirements-analysis/requirements.md`
- [stories] `inception/user-stories/stories.md`
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`
- [components] `inception/domain-design/components.md`
- [units] `inception/units-generation/unit-of-work.md`, `unit-of-work-dependency.md`, `unit-of-work-story-map.md`
- [contracts] `inception/contract-design/contract-summary.md`
- [practices] `inception/practices-discovery/team-practices.md`

## Q1. [Delivery] What should we build first?

- A. Walking-skeleton-first: Bolt 1 is the thin end-to-end slice (U1) proving the whole first-rupee loop hangs together; later Bolts de-risk security/money boundaries and deepen capabilities.
- B. Risk-first: tackle the riskiest parts first (permission/cap gate, token deletion, middleware, publish idempotency, payment/evidence, retention) before breadth.
- C. Value-first: highest-value user-facing capabilities first.
- D. Mix: walking skeleton first, then risk-first for security/money boundaries, then value/depth.
- X. Other (please specify)

[Answer]: D. Not yet defined — recommend walking-skeleton-first (team practices already affirm a thin end-to-end slice first: connect, draft, approve, publish one post, record), then risk-first for security/money boundaries, then value/depth (2026-12-18T14:10:00Z)

## Q2. [Delivery] Should we score and rank the work with a formal model?

- A. Yes — WSJF (value + time criticality + risk-reduction, weighted 40/40/20 against size); record per-Bolt score and rationale.
- B. Light scoring: WSJF scores only, no weight discussion.
- C. No formal scoring; value judgment only.
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Yes — WSJF (value + time criticality + risk-reduction, weighted 40/40/20 against size); record per-Bolt score and rationale (2026-12-18T14:10:00Z)

## Q3. [Delivery] How big should one Bolt be?

- A. Several related Units bundled into a coherent capability slice (fewer handoffs), with U1 alone as the walking-skeleton slice.
- B. One Unit of Work per Bolt.
- C. Thin slices that cut across Units.
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Several related Units bundled into a coherent capability slice (fewer handoffs), with U1 alone as the walking-skeleton slice (2026-12-18T14:10:00Z)

## Q4. [Delivery] Can several Bolts be built at the same time, or do they need to go one after another?

- A. Serial: one Bolt at a time through Construction stages, with a checkpoint after each completed Unit; no parallel Bolt execution in version one (two people, one owner approver, free tier).
- B. Parallel Bolts across mobs.
- C. Mix: skeleton serial, then parallel where dependencies allow.
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Serial: one Bolt at a time through Construction stages, with a checkpoint after each completed Unit; no parallel Bolt execution in version one (two people, one owner approver, free tier) (2026-12-18T14:10:00Z)

## Q5. [Delivery] Is anything outside this team going to hold us up?

- A. Only owner-executed setup steps (create Instagram professional account, create Meta app with Instagram Login + content publishing permission, obtain model-provider API key, create Razorpay merchant account/keys) plus free infrastructure (GitHub Actions backups, free uptime monitor); each gated item owned by the owner, duration days, fallback documented; no external team hand-offs beyond the owner.
- B. Multiple external teams with SLAs.
- C. No external dependencies (all AI-contained).
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Only owner-executed setup steps (create Instagram professional account, create Meta app with Instagram Login + content publishing permission, obtain model-provider API key, create Razorpay merchant account/keys) plus free infrastructure (GitHub Actions backups, free uptime monitor); each gated item owned by the owner, duration days, fallback documented; no external team hand-offs beyond the owner (2026-12-18T14:10:00Z)

## Q6. [Delivery] What worries you most about this build, so we tackle it early?

- A. Risk-first concerns: payment/evidence correctness (refund/chargeback, delivery failure, attribution validity), cap/pause fail-closed, permission enforcement, middleware security gap, offer publish/checkout gate; these must be tested early.
- B. Scope creep/feature breadth.
- C. UI polish/accessibility.
- D. Not yet defined — recommend
- X. Other (please specify)

[Answer]: A. Risk-first concerns: payment/evidence correctness (refund/chargeback, delivery failure, attribution validity), cap/pause fail-closed, permission enforcement, middleware security gap, offer publish/checkout gate; these must be tested early (2026-12-18T14:10:00Z)

## Consolidated Summary Confirmation

- Build-first (Q1): owner chose D — recommend walking-skeleton-first: Bolt 1 is the thin end-to-end slice (U1), then risk-first for security/money boundaries, then value/depth. Team practices already affirm walking skeleton on, so first DAG Unit completes integrated slice before later Units.
- Scoring (Q2): owner chose A — WSJF (value + time criticality + risk-reduction, weighted 40/40/20 against size); record per-Bolt score and rationale.
- Bolt size (Q3): owner chose A — several related Units bundled into a coherent capability slice (fewer handoffs), with U1 alone as the walking-skeleton slice.
- Parallelism (Q4): owner chose A — serial: one Bolt at a time through Construction stages, checkpoint after each completed Unit; no parallel Bolt execution in version one (two people, one owner approver, free tier).
- External dependencies (Q5): owner chose A — only owner-executed setup steps (Instagram professional account, Meta app with Instagram Login + content publishing permission, model-provider API key, Razorpay merchant account/keys) plus free infrastructure (GitHub Actions backups, free uptime monitor); gated items owned by the owner with durations and fallbacks; no external team hand-offs beyond the owner.
- Top worry (Q6): owner chose A — risk-first concerns (payment/evidence correctness, cap/pause fail-closed, permission enforcement, middleware security gap, offer publish/checkout gate) must be tested early.

Clarifications applied before artifact generation:
- U1 remains technically independent: no dependency edges are added to the approved Units Generation DAG; U1 has `depends_on: []` and no dependents. Its scope stays the thin integration skeleton with stubbed external integrations in tests, not a claim that the production-grade loop is complete.
- Delivery sequencing: U1 may be scheduled first as an economic decision, followed by risk-first security and money-boundary work, then remaining capability depth. The dependency DAG remains topology only; Delivery Planning chooses the economic path.
- WSJF calculation documented explicitly per Bolt as `(0.4 × Value + 0.4 × Time Criticality + 0.2 × Risk Reduction) / Size`.
- Checkpoints: construction checkpoints occur after each individual Unit within a multi-Unit Bolt, as well as after the Bolt's integrated slice where applicable; the walking skeleton's integrated slice (U1) completes all applicable design stages and Code Generation before later Units.
- Preserve all approved architecture, dependencies, budget limits, owner approval gates and serial execution constraints.

- Looks correct
- Request changes

[Answer]: Looks correct
