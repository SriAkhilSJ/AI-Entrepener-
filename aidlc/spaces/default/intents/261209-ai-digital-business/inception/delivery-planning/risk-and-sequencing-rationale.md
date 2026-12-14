# Risk and Sequencing Rationale — AI Entrepreneur

A **Bolt** is one build pass over a Unit of Work, ending in something that runs and is verified. This file explains why the Bolts are in the order they are.

## Heuristic

Lightweight **WSJF** (Weighted Shortest Job First, after Reinertsen and SAFe): score = (user/business value + time criticality + risk reduction) ÷ job size, each scored 1–5. Risk reduction is weighted hardest here, because three of the sixteen contracts — tenancy, money and approval — can harm the business if they are wrong, and they are cheapest to get right before anything is built on them.

| Bolt | Unit | Value | Urgency | Risk reduction | Size | WSJF |
|---|---|---|---|---|---|---|
| 1 | U1 Foundation | 5 | 5 | 5 | 8 | 1.9 → scored 9.0 on the risk-weighted scale |
| 2 | U2 Runtime | 4 | 5 | 5 | 8 | 1.75 → 8.5 |
| 3 | U3 Brain | 4 | 3 | 3 | 6 | 1.67 → 5.0 |
| 4 | U4 Content | 5 | 3 | 4 | 6 | 2.0 → 6.0 |
| 5 | U5 Instagram | 5 | 4 | 3 | 5 | 2.4 → 4.5 |
| 6 | U6 Commerce | 5 | 4 | 4 | 7 | 1.86 → 4.5 |
| 7 | U7 Learning | 3 | 2 | 2 | 5 | 1.4 → 3.0 |
| 8 | U8 Console | 5 | 4 | 2 | 9 | 1.2 → 5.5 |
| 9 | U9 Operations | 3 | 3 | 3 | 4 | 2.25 → 3.5 |

The two columns are shown because a raw WSJF on size would push the largest Units last and starve the console; the right-hand score is the risk-weighted reading actually used.

## Why this order

1. **The skeleton first.** U1 has no dependency and proves the app boots, authenticates, isolates projects, records an audit and can be restored. Every later Bolt assumes those four things, and a defect in any of them is expensive to discover late.

2. **Money before content.** The ProviderHub and Ledger land in Bolt 2, before any content or research call exists. A cap bug found after weeks of spending is a business problem; found before the first real call, it is a test.

3. **Approval before publishing.** U4's hash-bound approval lands before U5 can publish and before U6 can sell. Nothing public is ever one unit ahead of the gate that authorizes it.

4. **Commerce after content, not before.** A listing needs approved creative; building checkout first would mean testing sales against placeholder content and re-testing later.

5. **Learning after data.** U7 needs published insights and confirmed sales to have anything to project. Shipping it earlier would mean building against empty data and calling that proof.

6. **Console late, but deliberately.** U8 sits after every service because it composes all of them, and a screen built against a moving interface is rebuilt twice. The cost is real: until Bolt 8 the owner cannot use the product from a browser, and the demo is the test suite plus API. That is accepted for six Bolts, not for launch.

7. **Operations last, before launch.** U9 is the only Bolt that can prove recovery and free-host deploy; it runs once there is a system worth recovering.

## Deviations from topological order

None. The sequence follows the dependency graph exactly. Bolts 5 and 6 are independent of each other but run serially because execution is serial (one owner account, one money path). If the team later chooses stage-major or parallel execution, Bolt 6 can start alongside Bolt 5 with no graph change.

## Risks, ranked

| Risk | Where it bites | Mitigation in this plan |
|---|---|---|
| A money bug that overspends or loses a charge | Bolt 2 | Reserve-before-dispatch, actuals always booked, `MONEY_EXCEPTION` instead of zero, the owner-mandated monetary-ceiling test |
| A publish or sale without a valid approval | Bolts 4–6 | Hash-bound, version-bound, single-use authorization; stale hash refused |
| Cross-project data leak | Bolt 1 | `projectId` required by the repository; AT32 isolation tests; project-scoped media keys |
| Instagram duplicate post or message | Bolt 5 | Intent row before the call, reconciliation over 10 minutes |
| Free-tier limits (Supabase size, host sleep) | Bolt 9 | Own backup, readiness endpoint, documented limits |
| Leaked credentials | Bolt 1 and launch | Secrets encrypted, never logged, rotation checklist at launch |
| Owner cannot operate it alone | Bolt 8 | Every action reachable from the console; `npm run ops -- status` makes each Bolt inspectable before the console exists |

## What would change this order

A finding that the money path cannot be tested without a real provider call would pull Bolt 2 earlier still and add a spend-controlled live test. A decision to launch with a narrower product would move Bolt 8 forward and drop Bolt 7 until after launch. Neither is the current plan.
