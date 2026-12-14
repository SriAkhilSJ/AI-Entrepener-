# User Stories — Questions

## Sources

- [requirements] `inception/requirements-analysis/requirements.md`
- [scope] `ideation/scope-definition/scope-document.md`
- [practices] `inception/practices-discovery/team-practices.md`
- [review] Product-lead reviews of 2026-12-12

## Q1. [Product owner] What is the build order?

- A. The spine first: projects, portfolio, approvals, Brain, run — then business, then money, then learning (recommended)
- B. All ten agents first
- C. The content studio first
- X. Other (please specify)

[Answer]: A. The spine first. US1–US5 are the foundation; US6–US9 the business; US10–US11 the money; US12–US16 learning, quality and recovery.

## Q2. [Product owner] What proves the spine end to end?

- A. Create a project → approve one item → publish → record the result (US1 → US3 → US8)
- B. A finished dashboard
- C. Ten agents running
- X. Other (please specify)

[Answer]: A. The walking skeleton is US1 → US3 → US8.

## Q3. [Product owner] Where does quality-first live in the stories?

- A. A cross-cutting story (US15) plus acceptance tests AT35–AT37
- B. A separate "quality" feature
- C. Nowhere; it is a document rule only
- X. Other (please specify)

[Answer]: A. US15 and AT35–AT37 enforce best available provider, provider switching, cost/benefit, pause-and-ask, and quality measured independently of cost.

## Consolidated Summary Confirmation

- **Personas:** Owner (primary), Builder (repo/review only), Buyer, Brand/Sponsor.
- **Stories:** 19 vertical slices, all Must, each traced to FRs and acceptance tests. US17 (lifecycle), US18 (security/integrations) and US19 (accessibility/reliability) were added from the review.
- **Order:** foundation (US1, US17, US18) → Brain/runtime/quality (US4, US5, US13, US15) → research/learning (US6, US12) → content/approvals (US7, US3) → Instagram/DM (US8, US9) → money (US10, US11) → portfolio/privacy/ops (US2, US14, US16, US19).
- **Walking skeleton:** US1 → US3 → US8 — create, approve, publish, record.
- **Cap rule:** at a limit, pause; wait, authorize one over-cap operation, or raise the cap; a one-off does not change the default or unblock others.
- **Quality:** US15 + AT35–AT37; the caps are guards, not the target.
- **Risks:** approval versioning, cap concurrency, Instagram permissions, payment idempotency, provider independence.

- Looks correct
- Request changes

[Answer]: Looks correct
