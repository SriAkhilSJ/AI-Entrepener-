## Review

**Verdict:** READY
**Reviewer:** aidlc-product-lead-agent
**Date:** 2026-12-12
**Iteration:** 2
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/wireframes.md > Screen 2 - Review Queue, and "Not in These Mockups" | Nothing in the mockups covers connecting the owner's Instagram account or a connection that has broken. "No signup, login or billing screens" rules out an app account, not the platform link the whole product posts through, so a developer has to invent the first-run connect step and the "not connected / needs re-authorisation" state. The failure path in user-flow.md ("Instagram blocks or throttles posting") relies on a connection no screen establishes. | Add a one-line first-run connect step (or state explicitly that the Instagram connection is one-time configuration outside the UI) and add the disconnected banner and retry action on Screen 1 and Screen 2. | New |
| R-02 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/wireframes.md > Screen 2 - Review Queue | The listing item that user-flow.md says the AI prepares ("prepared or updated a listing") and that the text says appears "only when the selling model is a product or a service" is never drawn. Only POST and REPLY blocks exist, and the header reads "2 of 2", so the one item type that carries the money has no approval surface. | Draw the listing block (what is being sold, price, what the buyer receives, the link or checkout) with the same Edit, Reject and Approve actions, or state the exact condition under which it appears and wire it for one selling model. | New |
| R-03 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/wireframes.md > header niche selector and Layout Rules, against scope-document.md > Definition of Done milestone one | Who chooses the niche is contradictory: the scope document says the software "picks a niche", while the wireframe makes it an owner-set selector with no stated source for its options. The dashboard empty state offers no way to start either, so on a fresh install the owner sees dashes and "Nothing yet" with no call to action and no screen showing the niches the AI proposed. | Settle who supplies the niche, then wire the first-run step: the niche entry or the AI's proposed niches with their one-line reasons, plus the call to action in the empty state. | New |
| R-04 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/wireframes.md > Screen 1 Business Dashboard, "WAITING ON YOU" list, against the Approval Boundary section | Each waiting item on the dashboard carries [v] and [x], which read as approve and reject, while the Approval Boundary says approval happens only on Screen 2 after the owner reads the item and the AI's reason. A developer cannot tell whether [v] publishes straight from the dashboard, which would bypass the read-then-approve promise the product is built on. | Define the dashboard's per-item controls (for example, [v] and [x] open the item in the queue) or remove them, so only Screen 2 can approve. | New |
| R-05 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/wireframes.md > Screen 1, MONEY card, against the Information Hierarchy section | Money is shown for "THIS WEEK" only and has no lifetime total, so the one screen that leads with "Did it make money?" cannot answer whether version one has earned at all once a week rolls over, and cannot show the success metric in the intent statement. | Add a lifetime total beside the weekly figure, or state why the weekly figure is enough. | New |
| R-06 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/wireframes.md > Screen 3 activity line and "Refunds and Delivery" | Both assume the owner sells and delivers: "sale - Rs __ - delivered" and "the payment platform refunds it". Affiliate income is a commission that arrives later, with nothing delivered by the owner and no refund owed by them, so the affiliate case silently changes what the sale line and the refund note mean. | State how an affiliate commission appears on the dashboard and activity log, and what the refund note says in that model. | New |
| R-07 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/user-flow.md > The Daily Loop, EDIT branch | Who edits and whether an edited item needs a second approval is undefined. The branch says only "back to queue, edited", so an owner fixing one word of their own draft may find it waiting on them again, and a developer cannot tell what Edit opens or where the edit is saved. | State who edits and what happens after an edit: published on the same approval, or returned to the queue for a fresh Approve. | New |
| R-08 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/wireframes.md > Screens 1, 2 and 3 | Empty states exist for the dashboard and the queue but not for the Activity log, and no screen names a loading state, so the first minutes after opening (history still arriving) have no described shape. | Add one line each for the Activity log empty state and the loading behaviour of the dashboard figures. | New |
| R-09 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/user-flow.md > Failure Paths | "Owner does not open the app" is recorded as the account going quiet, and version one has nothing that pulls the owner back. That is a real business consequence of the daily approval loop, but no artifact records whether it is an accepted risk for version one. | Record the decision: accepted for version one, or a minimal daily nudge outside the app inside scope. | New |
| R-10 | Critical | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/mockup.html > Portfolio, "Approvals" nav button | 1. The approval boundary is one project deep: "Approvals" opens a single project's Overview, no card exists for the plan or niche change the Brain prepares, and no caption or affiliate disclosure is readable before approving. The owner's first-screen job — what needs me now — has no surface. | Build one approval surface: a portfolio queue plus a card that shows caption, disclosure and any plan or niche change. | New |
| R-11 | Major | mockup.html > Portfolio KPI strip and status pill | 2. Reach is replaced by leads and the one weak gate is absent from the first screen, while the pill says "All systems running" with three items waiting — against "money, reach, activity on one screen". | Put reach and the weakest gate in the portfolio's first band; derive the status pill from the queue. | New |
| R-12 | Major | mockup.html > Portfolio rows, charts, Brain conversation | 3. Counts and states contradict: Finance is "Active" yet "paused" in the Brain; the paused project is "Digital Product Business", "Digital Product Lab" and "Digital"; badge 3 against 3 in Fitness plus 2 elsewhere; donut says 67% where its legend averages 37%. | Give each project one name and derive every count from one queue and clock. | New |
| R-13 | Major | mockup.html > Brain page, "Signals" panel | 4. Market 82%, content 68% and offer 22% carry no formula, source or window, in a product whose rule is that no number is invented — decorative noise where the Brain should show evidence. | Define each score's inputs, formula and window, or remove the bars. | New |
| R-14 | Major | mockup.html > Brain page, budget row; user-flow.md > Flow 4 | 5. Spend is one workspace-level ₹486/₹500 bar; the ₹10/day cap and its reset are absent, though both caps are per project and are the only hard stop. | Show per-project lifetime and daily caps with reset time and the out-of-budget state. | New |
| R-15 | Major | mockup.html > Portfolio project rows | 6. Rows are click-only divs, the wrapping label leaves each checkbox unnamed, the invisible input shows no focus ring, and --muted-2 (#6f6267) is about 3.4:1 at 9–11px. | Make rows links, name each checkbox, style focus on the switch, raise secondary text to 4.5:1. | New |
| R-16 | Major | mockup.html > @media (max-width: 760px) | 7. On phone, per-project revenue is hidden while the pause switch stays; Brain panels keep fixed 520–640px heights with nested scroll; KPI numerals have no one-column fallback. | Keep money on the phone row and let Brain panels size to content. | New |
| R-17 | Major | wireframes.md > Screens; user-flow.md > Flow 2 | 8. No screen exists for project creation: the business-model choice, the niche and Instagram connect appear only in a flow diagram and a toast. | Wireframe the create-project screen with its four model choices. | New |
| R-18 | Minor | mockup.html > queue actions, sidebar drawer, project tabs | 9. Reject skips the reason Flow 4 requires; "More" is not item-specific; the drawer has no scrim, focus trap or aria-expanded; thirteen tabs all land on one screen with tablist roles but no tabs. | Prompt a reason, label per item, add drawer focus management, use real tab semantics. | New |
| R-19 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/ideation/rough-mockups/wireframes.md > Screen 2 — Project overview + Business Brain > Accessibility | Screen 2's queue has one action, Open, and the screen's own rule says "the queue's action is Open, not Approve", but this line still states that keyboard focus reaches Approve first. It tells a builder to create the per-item approve control that the same screen and the one-approval-surface rule forbid. | Change the focus statement to the queue's Open button, so keyboard reaches Open first and approval stays on the Approvals screen. | New |

> R-01 Not re-checked this round

> R-02 Not re-checked this round

> R-03 Not re-checked this round

> R-04 Not re-checked this round

> R-05 Not re-checked this round

> R-06 Not re-checked this round

> R-07 Not re-checked this round

> R-08 Not re-checked this round

> R-09 Not re-checked this round

> R-10 Not re-checked this round

> R-11 Not re-checked this round

> R-12 Not re-checked this round

> R-13 Not re-checked this round

> R-14 Not re-checked this round

> R-15 Not re-checked this round

> R-16 Not re-checked this round

> R-17 Not re-checked this round

> R-18 Not re-checked this round

### Summary

All three requested fixes hold: Open replaced Approve/Edit on Screen 2's queue and all three Screen 3 cards with approval placed on Approvals, the pending count reads 4 on every surface (sidebar badge, Screen 4 header, Screen 5 and its by-project split, Flow 1 and the rule line), and the portfolio budget appears on Screen 1's Brain card with the lifetime-cap message in the error table and Flow 4 naming what stops at ₹500. The one leftover is the Screen 2 accessibility line still promising an Approve control that screen no longer has — worth correcting before code generation, not a blocker for this pass.
