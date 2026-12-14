# Cross-Unit Traceability — does the assembled system cover the requirements?

Every acceptance criterion was traced per unit. This checks the **seams** — the places where one unit's output is another's input — because that is where a green suite can still hide a broken product.

## 1. The seams, and whether they are joined

| Seam | What crosses | Evidence it works | Verdict |
|---|---|---|---|
| u1 → u2 | `takeApproved` hands out one item with an attempt | `tests/voice/publish.test.ts` builds a real item and publishes it | **joined** |
| u2 → u1 | `recordPublishResult` closes the attempt | `tests/voice/idempotence.test.ts`, `tests/clock/tick.test.ts` | **joined** |
| u3 → u1 | `enqueue` a draft with reason, basis, image | `tests/mind/drafts.test.ts` queues all five kinds | **joined** |
| u3 → u4 | a `LinkToken` at draft time, so the caption carries a real link | **not joined**: u4 mints the token at manufacture, after approval | **GAP 1** |
| u4 → u1 | `recordProduct` gives the publish path its buy link | `tests/shop/manufacture.test.ts` (the product and the buy link are recorded) | **joined** |
| u1 → u5 | the fold feeds the dashboard | `tests/face/dashboard.test.ts` | **joined** |
| u3 → u5 | the Weekly read embedded | `tests/e2e/weekly.spec.ts` through the dashboard | **joined** |
| u4 → u5 | the Sales screen embedded | `tests/e2e/sales.spec.ts` | **joined** |
| u1's approval card → u4's price | the owner types a price | **not joined**: the card has no price field; the ladder always wins | **GAP 2** |
| u2's read → the money facts | a pending fact is retried on the read tick | **partly joined**: the Sales screen retries first; the tick does not | **GAP 3** |

## 2. The three gaps, in plain terms

**GAP 1 — a listing's caption has no buy link when you approve it.** u2 refuses to publish a caption whose link was not in the approved text, and the design says u3 mints the link token at draft time. It doesn't yet: u4 mints it at manufacture. In practice a listing would be **held** with "the caption doesn't carry the buy link" rather than published. Nothing is sold wrongly; nothing is sold at all.

**GAP 2 — you cannot type a price.** You chose "I set the price, the ladder is the suggestion". The data model supports it (`priceSource: owner`) and manufacture honours it, but the approval card has no field, so every product takes the ladder rung.

**GAP 3 — a money fact is retried on the Sales screen, not on the clock.** If a delivery fact fails to land, the total is short until someone opens Sales. u4's own retry runs there. It is a staleness bug, not a wrongness bug: the number appears once the page is opened.

## 3. What this means for release

The product's promise — *nothing publishes or sells without your approval, and a paid customer always gets their file* — holds. What fails is narrower and specific: **a listing cannot yet reach a buyer**, because of GAP 1, and **you cannot set a price**, because of GAP 2.

Both are small, both are cross-unit, and both are fixes in already-approved units rather than new work. They are recorded here so they are not discovered by a buyer.

## 4. Requirements coverage rollup

| Requirement group | Covered | Notes |
|---|---|---|
| FR1 access | yes | sign-in, session, rate limit |
| FR2 connection | yes | three states, banner, re-auth |
| FR3 niche | yes | set, applied from the next run |
| FR4 run | yes | 04:00, limits, defect on overrun |
| FR5 drafts | yes | caption, hashtags, image, reason |
| FR6 approval | yes | approve, edit, reject, time picker |
| FR7 publishing | yes | one call, one attempt, hold on failure |
| FR8 listing | **partly** | proposed and manufactured; GAP 1 blocks the post |
| FR9 sale, delivery, refund | yes | the four states, PAID NOT DELIVERED, refunds |
| FR10 dashboard | yes | money first, one fold |
| FR11 activity | yes | one line per action |
| FR12 guardrails | yes | three moments, fail closed |
| FR13 pause and stop-loss | yes | owner-only resume, four weeks |
| FR14 weekly read | yes | one gate, sales first, revert |
| FR15 export | yes | 27 tables, seven excluded by name |
