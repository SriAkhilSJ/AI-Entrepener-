# Domain Design — Questions

## Sources

- [requirements] `inception/requirements-analysis/requirements.md`
- [stories] `inception/user-stories/stories.md`
- [mockups] `inception/refined-mockups/mockups.md`, `interaction-spec.md`
- [codekb] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/`
- [practices] `inception/practices-discovery/team-practices.md`

## Q1. [Architect] What is the architecture style?

- A. One modular monolith, 18 components separated by module boundaries
- B. Microservices
- C. A second backend service beside Next.js
- X. Other (please specify)

[Answer]: A. One modular monolith on free hosting; component contracts are explicit so a later split can preserve them.

## Q2. [Architect] How is project isolation enforced?

- A. `project_id` on every project-owned record; every query, job and file path scoped; isolation tested
- B. A UI filter only
- C. Separate databases per project
- X. Other (please specify)

[Answer]: A. Structural tenancy; a missing scope is a test failure (AT32).

## Q3. [Architect] How are providers chosen?

- A. A ProviderHub behind capability interfaces; best available provider per task; a cheaper one only on an equal-or-higher quality score; switching by configuration
- B. Hard-code one provider
- C. Choose the cheapest
- X. Other (please specify)

[Answer]: A. Quality first, finance second; cost/benefit and the quality evaluation are shown before an expensive call.

## Q4. [Architect] What is the content rendering guarantee?

- A. Local rendering is guaranteed; Canva is conditional; Gemini Omni is optional and budget-approved
- B. Canva only
- C. Gemini only
- X. Other (please specify)

[Answer]: A. Local renderer is the guaranteed path (AT38); Canva preferred when entitled; Gemini optional.

## Q5. [Architect] How are the caps enforced?

- A. ₹500 lifetime across the portfolio, ₹10/day per project, atomic reservation before a call, pause-and-ask at a cap
- B. ₹500 per project
- C. A check-then-call without reservation
- X. Other (please specify)

[Answer]: A. Portfolio lifetime + per-project daily + atomic reservation; wait / one over-cap / raise; never silently downgrade.

## Q6. [Architect] How is an approval versioned?

- A. Bound to the content hash; any edit invalidates it and returns the item to Waiting
- B. Approve once per item
- C. No versioning
- X. Other (please specify)

[Answer]: A. Content-hash versioning; the UI shows the version being decided.

## Q7. [Architect] How do long jobs run?

- A. Postgres-backed jobs with a worker tick; visible status within 60s; progress, timeout, failure, retry
- B. Synchronous requests
- C. Redis queue
- X. Other (please specify)

[Answer]: A. Postgres jobs, no Redis, one leased worker per project.

## Q8. [Architect] Who is the account and who builds?

- A. One owner account; two builders through branches and pull-request reviews
- B. Two app users
- C. A shared login
- X. Other (please specify)

[Answer]: A. One owner account; the second person is a builder/reviewer, not an app user.

## Consolidated Summary Confirmation

- **Style:** one modular monolith, 15 components.
- **Tenancy:** `project_id` on every record; scoped queries, jobs and files.
- **Providers:** ProviderHub, quality-first, config-switchable; cost/benefit and quality evidence before expensive calls.
- **Rendering:** local guaranteed; Canva conditional; Gemini optional.
- **Caps:** ₹500 portfolio lifetime, ₹10/day per project, atomic reservations, pause-and-ask.
- **Approval:** content-hash versioning.
- **Jobs:** Postgres-backed, async, 60s status.
- **Team:** one owner account, two builders.
- **Decisions:** 12 ADRs in `decisions.md`.

- Looks correct
- Request changes

[Answer]: Looks correct
