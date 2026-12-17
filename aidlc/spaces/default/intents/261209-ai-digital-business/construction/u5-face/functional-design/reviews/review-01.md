## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-11T21:00:02Z
**Iteration:** 1
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u5-face/functional-design/frontend-components.md > The embed rule | Embedding u4's Sales screen is not a read-only embed. `src/app/sales/page.tsx` runs `retryPendingFacts` and `reconcilePayments` before it reads — an outbound provider call on every load — then opens its own DB. Importing it puts that call inside the dashboard request, so §4's "four reads, all indexed" and the 3-second budget do not hold as written, and a provider outage now changes the dashboard's shape. | Say how the embed avoids u4's read-time side effects (for example, u4 exposes a pure presentational component fed by the dashboard's own data pass, or those two steps are skipped when rendering embedded), and update §4 and the 3-second budget to describe the real number of reads. | New |
| R-02 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u5-face/functional-design/frontend-components.md > Component table (WeeklyReadEmbed) and Accessibility | The embed interface does not match the screens being embedded. `WeeklyReadEmbed` takes `analysisId`, but `src/app/weekly/page.tsx` takes no props and always renders the latest analysis, so a developer has no way to pass one. Both embedded route components also render their own `<h1>` ("The Weekly read", "Sales"), which contradicts the stated accessibility rule that the dashboard's `h1` is "This week" and leaves three top-level headings on one page. | Either drop the `analysisId` prop (render whatever u3's screen shows) or have u3 name a component that accepts it, and state that the embedded screens render without their own `h1` — naming which component supplies each heading. | New |
| R-03 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u5-face/functional-design/frontend-components.md > WaitingBlock props | `WaitingBlock` takes a `cap` prop and "at the cap it says so", but the functional spec defines no queue cap and u1 exposes only `waitingCount()` (a number). Nothing names where `cap` comes from or what the sentence says. | Remove `cap` or name the u1 value it reads and the exact wording shown at the cap. | New |
| R-04 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u5-face/functional-design/functional-spec.md > §6 Workflow — export | "Everything recorded" is claimed, but the named contents omit products and their manufactured files, published post references, and the usage/spend facts u1 keeps. Conversely, if "every record" is read literally it would pull in the workspace settings row that holds the encrypted Instagram credential, which the exclusion column only covers as "the token". | List the record kinds the file contains and state explicitly that the settings/credential row is excluded, so the export does not leak the token blob and the owner knows what "everything" means. | New |

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| none listed for this stage | n/a | No stage validation tools were named in the brief; findings come from reading the artifacts against `unit-of-work.md`, `stories.md`, `mockups.md` and u1's `fold.ts` plus the two embedded screens. |

### Summary

The read-it-don't-compute-it stance holds against u1 (`MoneySummary` supplies week, lifetime, sales count and refunded count; `waitingCount` supplies the queue number), so the money block cannot disagree with the ledger. The gap is the embeds: u4's screen is not a passive read and both embedded screens bring their own `h1` and read path, so the one-pass, three-second dashboard and the single-heading rule need one more sentence of design.
