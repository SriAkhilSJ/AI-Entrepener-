# Units Generation — Questions

## Sources

- [components] `inception/domain-design/components.md` — 18 components, 12 ADRs
- [requirements] `inception/requirements-analysis/requirements.md`
- [stories] `inception/user-stories/stories.md` — 19 stories
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`
- [practices] `inception/practices-discovery/team-practices.md`

## Q1. [Architect] How are units cut?

- A. By change cadence and failure boundary, not by layer: 8 units over the 18 components
- B. One unit per component (18 units)
- C. Two units: backend and frontend
- X. Other (please specify)

[Answer]: A. Grouping follows who fails together and who changes together, so a unit can be built and tested on its own.

## Q2. [Architect] How coarse is each unit?

- A. Coarse: the foundation and runtime are separate, but console, commerce and content are each one unit
- B. Fine: split every component
- X. Other (please specify)

[Answer]: A. Coarse enough that a unit's tests can pass without later units.

## Q3. [Architect] May units proceed in parallel?

- A. Strict topological order only
- B. Parallelism where the DAG allows: after content, Instagram and commerce run side by side
- X. Other (please specify)

[Answer]: B. The DAG decides; Delivery Planning later chooses the economic path.

## Q4. [Architect] What are the integration contracts between units?

- A. Direct in-process module calls with typed interfaces; shared Postgres with `project_id` tenancy; Chronicle events for the audit
- B. HTTP between units
- C. Shared database tables with no interfaces
- X. Other (please specify)

[Answer]: A. One deployable, explicit module boundaries, no network hop inside it.

## Q5. [Architect] What is the deployment model?

- A. One modular monolith on free hosting; units are modules, not services
- B. Independent services
- X. Other (please specify)

[Answer]: A. One deployable; unit boundaries are code boundaries, preserving a later split.

## Q6. [Architect] What kind is each unit?

- A. U1–U6 service, U7 ui, U8 packaging
- B. All service
- X. Other (please specify)

[Answer]: A. The kind decides which construction design artifacts each unit owes.

## Plan Approval

- Approve Plan
- Revise Plan

[Answer]: Approve Plan — 8 units, DAG cycle-free, the walking skeleton is U1 + U4 + U5 + U7.

## Consolidated Summary Confirmation

- **Units:** 8 — U1 foundation, U2 runtime, U3 intelligence, U4 content, U5 Instagram, U6 commerce, U7 console, U8 operations.
- **Kinds:** U1–U6 `service`, U7 `ui`, U8 `packaging`.
- **DAG:** U1 → U2 → U3 → U4 → {U5 ∥ U6} → U7 → U8; no cycles.
- **Contracts:** in-process typed interfaces, one Postgres with `project_id`, Chronicle for audit.
- **Deployment:** one modular monolith on free hosting.
- **Coverage:** all 19 stories assigned; traceability has 0 findings.

- Looks correct
- Request changes

[Answer]: Looks correct
