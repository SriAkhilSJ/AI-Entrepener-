# Build and Test — Summary

## Verdict

**The assembled project builds, and the tests pass: 833 unit and integration tests, 57 browser tests, 92.3% of lines, `npm run ci` exit 0.**

The cross-unit coverage gate passes with **nothing uncovered** — every FR, every AC and every NFR traces to a file that exists.

**It is not release-ready yet**, and the reason is not the test suite. Three seams between units are not joined, and two of them stop a sale from happening. They are listed below as findings, with the fix each needs.

## 1. What was verified

| Check | Result |
|---|---|
| type check | clean |
| lint | clean |
| build | 26 routes, `/` at 109 kB, no chart chunk |
| unit + integration | 833 passing |
| browser | 57 passing |
| coverage | 92.32% lines against an 80% floor |
| cross-unit traceability | pass, zero uncovered |
| live-provider guard | a live call is refused without the flag |

## 2. The three findings

### F1 — a listing's caption carries no buy link (blocks selling)

u2 publishes only text that was approved, and u2's rule is that a listing's caption must contain its own buy link. u4 mints that link at manufacture — **after** approval. So a listing is held with "the caption doesn't carry the buy link", and nothing is ever sold.

**Fix:** u3 mints the `LinkToken` when it drafts the listing, as BR4.4 says, so the caption the owner approves already contains `/go/<token>`. One function moves, plus a test that a drafted listing's caption contains the link that manufacture later resolves.

### F2 — you cannot type a price (blocks your own decision)

You chose "I set the price; the ladder is the suggestion". Manufacture honours `priceSource: owner`, but u1's approval card has no price field, so the ladder always wins.

**Fix:** a price field on the approval card for listings, defaulted to the ladder rung, validated ₹1–₹1,00,000, passed through C4. One input and one column write.

### F3 — a money fact is retried on a screen, not on the clock (staleness)

If a delivery fact fails to land, the total is short until someone opens Sales; u4's retry runs there. Nothing is wrong, it is briefly late.

**Fix:** u2's read tick calls u4's `retryPendingFacts` before doing its own work. Two lines, one test.

## 3. What was not tested, and why it is acceptable

A live Instagram post, a live payment and a live model call are not tested: each would post publicly or spend money on every push. Each has a written manual step in `integration-test-instructions.md`, run once with real credentials.

## 4. Recommendation

**Loop back to fix F1 and F2**, then re-run `npm run ci`. They are two small changes in u3 and u1, both with tests, and without them the product's core loop — propose a listing, sell it, deliver it — cannot complete. F3 can go with them; it is two lines.

If they are fixed, this build is ready for its first real run: `npm run dev`, fill `.env.local`, and walk the integration checklist.
