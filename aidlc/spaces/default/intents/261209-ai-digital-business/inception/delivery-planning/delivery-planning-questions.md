# Delivery Planning — Questions

## Sources

- [requirements] `inception/requirements-analysis/requirements.md`
- [stories] `inception/user-stories/stories.md` — 19 stories
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`
- [components] `inception/domain-design/components.md` — 18 components
- [units] `inception/units-generation/unit-of-work.md`, `unit-of-work-dependency.md` — 9 units
- [contracts] `inception/contract-design/contract-summary.md` — 16 contracts
- [practices] `aidlc/spaces/default/memory/team.md`, and `inception/practices-discovery/team-practices.md`

## Q1. [Delivery] What should we build first?

- A. A thin end-to-end slice that proves the spine, then risk-weighted order behind it
- B. The riskiest parts first (money and approval boundaries)
- C. The most visible parts first (screens)
- X. Other (please specify)

[Answer]: A. The skeleton proves the app runs end to end; the money, approval and tenancy boundaries are then built immediately after it, not last.

## Q2. [Delivery] Do we score and rank with a formal model?

- A. Lightweight WSJF: (value + urgency + risk reduction) ÷ size, with risk weighted heavily for the money and approval work
- B. No scoring; follow the dependency graph and judgment
- C. Pure value-first
- X. Other (please specify)

[Answer]: A. Lightweight WSJF, risk-weighted; the score is recorded per Bolt so a later re-order is explainable.

## Q3. [Delivery] How big is one Bolt (one build pass over a piece of work, ending in something that runs)?

- A. One Unit of Work per Bolt
- B. Bundle related Units per Bolt
- C. Thin cross-Unit slices
- X. Other (please specify)

[Answer]: A. One Unit per Bolt, so every Bolt ends at a verified checkpoint and a failure cannot hide inside a bundle.

## Q4. [Delivery] Can Bolts run at the same time?

- A. One after another (serial)
- B. Parallel where the graph allows
- X. Other (please specify)

[Answer]: A. Serial. Two builders on one owner account; serial keeps the approval boundary and the money path single-threaded.

## Q5. [Delivery] What outside dependencies could hold us up?

- A. Gemini API credit, Meta app review and Instagram tokens, Razorpay keys, SearXNG, free hosting, Supabase Free limits
- B. Nothing external
- X. Other (please specify)

[Answer]: A. All six are tracked in `external-dependency-map.md` with owner, lead time, blocking Bolt and the fallback if it slips.

## Q6. [Delivery] What worries you most about this build?

- A. The money and approval boundaries: a wrong cap, an unrecorded charge, or a publish without a valid hash-bound approval
- B. Performance
- C. The visual design
- X. Other (please specify)

[Answer]: A. Money, approval and tenancy are the three contracts that can harm the business; they are built and tested in Bolts 1 and 2, before any content or sales work.

## Per-Bolt questions

Answered inside `bolt-plan.md`, one entry per Bolt: the Units bundled, whether it is the walking skeleton, its Definition of Done, what shipping it proves, the expected demo, and the mob.

## Consolidated Summary Confirmation

- **First:** a thin end-to-end slice (walking skeleton) over U1, then risk-weighted order.
- **Scoring:** lightweight WSJF, risk heavily weighted.
- **Bolt size:** one Unit per Bolt.
- **Execution:** serial, unit-major.
- **U1 vs U9:** Bolt 1 proves the **recovery mechanism** (encrypted export, re-import round trip) and never claims C15; Bolt 9 owns C15 — scheduled snapshots, 7-daily/4-weekly retention, monthly drill and restore API.
- **Before the console:** `npm run ops -- status` is the checkpoint interface, extended by each Bolt (projects/audit, jobs/caps/exceptions, sources, approvals, publications, sales, projection).
- **Checkpoint gate:** `npm run ci` green and the Bolt's critical contract test passing; `ops` shows the demo's records; the second builder reproduces the demo; no open money exception or unexplained pause; the owner has seen both.
- **External:** six tracked dependencies with fallbacks; Bolts 1–2 need no external account.
- **Biggest risk:** money, approval and tenancy boundaries — built first after the skeleton.
- **Verification:** `npm run ci` at every checkpoint (already authorized).

- Looks correct
- Request changes

[Answer]: Looks correct
