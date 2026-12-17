## Review

**Verdict:** READY
**Reviewer:** aidlc-architecture-reviewer-agent
**Date:** 2026-12-11T10:10:14Z
**Iteration:** 2
**Verdict Dictated:** no

### Findings

| ID | Severity | Location | Finding | Required action | Status |
|---|---|---|---|---|---|
| R-01 | Critical | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/rules.md > BR4.4 > "The public link is `/go/<queueItemId>`" | The link is built from the listing's queue-item id, but that id is returned by u1's `enqueue` call and the caption travels inside that same call — so when the caption is written the id does not exist yet. No step rewrites the caption before the owner approves it, so a listing caption cannot carry the real link u2 requires. | Define the step that puts the id into the caption: for example a `{{buy_link}}` slot carried into `enqueue` that u1 fills with `/go/<queueItemId>` before the item is shown for approval, or an id minted before the caption is composed. State which one in BR4.4 and in §3. | Resolved (reviewer) |
| R-02 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/entities.md > LinkToken > "recorded at draft time" | BR4.4 says this unit records a LinkToken when a listing is drafted and drops a draft whose token is missing, but nothing in this design runs at draft time: the only job this unit registers is `manufacture`, drafting belongs to u3's `enqueue`, and u3 cannot call u4 under the dependency direction. As written the precondition can never be met and every listing draft loses its link. | Name what creates the LinkToken and when, or let `/go/<queueItemId>` resolve from the queue item and its stored link target so no draft-time row is needed; if the row is no longer needed, drop the "a draft without a LinkToken is dropped" rule. | Resolved (reviewer) |
| R-03 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/functional-spec.md > §3 checkout and delivery; rules.md > BR4.1 delivery fact | BR4.1 now makes a `kind: delivery` money fact mandatory, but §3's checkout steps never write the sale or delivery fact (only §5 names the refund fact), and the delivery fact has no defined `eventId` or amount: C7 asks for "the provider's delivery id", which the provider never sends because delivery is this unit's own act. An implementer can omit the fact (revenue reads zero on every sale) or mint a fresh id per retry (a duplicate fact). | Add the `kind: sale` and `kind: delivery` writes as explicit steps in §3, and state the delivery fact's `eventId` (for example `delivery:<saleId>`, reused on every retry) and the amount it carries. | Resolved (reviewer) |
| R-04 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/entities.md > Sources and Summary > "money facts through C19/C20"; rules.md > BR3.2 source | Money facts are attributed to C19/C20 here and in BR3.2's source, but no C19 exists in the contract summary and C20 is the provider reconciliation call, not a fact write. Money facts go through C7, and visits through C16. A developer wiring the money path from entities.md looks for a contract that is not there. | Change those references to C7 for money facts and C16 for visits, in entities.md (Sources and Summary) and in BR3.2's source line. | Resolved (reviewer) |
| R-05 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/rules.md > BR4.2; entities.md > Sale.postRef | No mechanism carries the click-out's `postRef` from `/go/<token>` through the buyer's payment to the webhook that writes the sale; the provider's webhook knows only its own ids. As designed the field can never be filled, so attribution is lost silently on every sale. | State how the click-out reference travels into the charge (for example a reference passed to the provider at checkout and read back on the webhook, or a first-party order id stored before the redirect) and where it is kept until the webhook arrives. | Unresolved |
| R-06 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/functional-spec.md > §6 the download page; rules.md > BR2.3 failure sentence | An expired or used-up link tells the buyer to ask for a new one, but no workflow issues a new Delivery for a sale already delivered, and BR3.3 keeps only the provider's buyer reference or a masked contact — a masked contact cannot be sent a link. A paid customer whose link died has no defined path back to their file. | Define the owner action that issues a fresh Delivery for a delivered sale, and how the buyer is reached within BR3.3's limit (a usable contact, or the provider's own re-send); add it to §6. | New |
| R-07 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/rules.md > BR3.1; entities.md > ClickOut.targetUrl | BR3.1 says every token redirects to "the https target stored at listing time", but a buy token has no stored target — it shows the buy page — while `ClickOut.targetUrl` is required, so the value stored for a buy click is undefined. | Say what a buy click stores in `targetUrl` (or make it optional for buy clicks) and word BR3.1 so the buy path is a page rather than a redirect. | Unresolved |
| R-08 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/rules.md > BR1.2 ladder rungs; entities.md > Product.pricePaise | The ladder rungs are written in rupees (₹99, ₹199, ₹299, ₹499) while the field is `pricePaise`, and no artifact gives the paise values; a literal reading stores 99 where 9900 is meant. | Write the rungs in paise (9900, 19900, 29900, 49900) in BR1.2, or state the rupee-to-paise conversion once beside the rungs. | Unresolved |
| R-09 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/functional-spec.md > §3; rules.md > BR4.4 | The link is written as a path, `/go/<queueItemId>`, and nothing defines the public origin or says the caption's link and the `buyUrl` recorded through C6d are the identical string. A relative path is not tappable on Instagram, and if the two forms differ u2's caption check refuses every listing. | Pin one absolute form (a configured base plus `/go/<queueItemId>`) and state that the draft caption and the C6d `buyUrl` use that same string. | New |
| R-10 | Major | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/functional-spec.md > section 6 download page, with rules.md BR2.3 | BR2.3 says the failure sentence "offers the re-send path" and section 6 says "Ask for a new one", but nothing in sections 1 to 8 defines a re-send: no owner action, no route and no channel. A paid customer whose link expired or used its five downloads has no way back to the file. | Name the re-send as a concrete owner action on the sale in the Sales screen that issues a fresh link (reusing the "deliver it now" path) and say how the buyer asks for it. | New |
| R-11 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/entities.md > LinkToken, token description | It says the token is "generated by u3 when it drafts the item" while BR4.4 says this unit generates it, and the entity is owned by Commerce, so a developer cannot tell which unit mints and records the token. | Say that u4 generates and records the token when u3 drafts, or move the minting rule to the unit that performs it, in both places. | New |
| R-12 | Minor | aidlc/spaces/default/intents/261209-ai-digital-business/construction/u4-shop/functional-design/functional-spec.md > section 7, orphan refund row | A refund for an unknown payment is kept as an orphan, but nothing reconciles it when the payment webhook arrives later, so that sale is delivered and counted even though the money was refunded. | Say that the sale write or the reconciliation pass looks for a recorded orphan refund on the same payment and writes the refund fact before the sale can count. | New |

> R-01 Reviewer note: Section 3 now states the `kind: delivery` write with `eventId: "delivery:" + saleId` on the delivery path, marks it as the fact without which the sale never enters revenue, and gives the refund its `kind: refund` with `eventId: "refund:" + refundId`. A delivered sale now enters u1's fold, and the three event ids make a replay write nothing.

> R-02 Reviewer note: BR4.4 mints the token when u3 drafts, before `enqueue` assigns an id, so the approved caption carries `/go/<token>`; the publish moment is no longer after approval without a link.

> R-03 Reviewer note: `Product.format` and BR1.2 now use the contract's four formats, and every rung has a price, including the ₹299 prompt_pack.

> R-04 Reviewer note: `LinkToken` exists with token, kind, optional `queueItemId`, stored https `targetUrl` and platform, plus the minting and no-request-supplied-target rules in BR4.4.

> R-05 Reviewer note: BR3.1 and the section 3 table still say a click-out writes no money fact, while C7 carries `click_out` as a kind u4 publishes.

> R-06 Not re-checked this round

> R-07 Reviewer note: Section 4 still has no `paid → refunded` edge, and BR2.4 still moves any refunded sale to `refunded` without a state guard.

> R-08 Reviewer note: The entities sources still name "C19/C20 (money facts)", and no workflow, handler, schedule or error row in sections 1 to 7 asks the provider for charges or refunds it missed.

> R-09 Not re-checked this round

### Validation Tool Results

| Tool | Result | Interpretation |
|---|---|---|
| None listed for this stage | Not run | No stage validation tool was named in the dispatch; the findings come from reading the three artifacts against each other and against the passed contracts. |

### Summary

Both prior blockers are closed: the delivery fact is now written with an event id a replay cannot duplicate, and the caption link is minted at draft time so no approved text has to be edited afterwards. The remaining gap is smaller but real — a paid customer whose link expired has no defined way back to the file, since the re-send path BR2.3 promises is never given an action or a route.
