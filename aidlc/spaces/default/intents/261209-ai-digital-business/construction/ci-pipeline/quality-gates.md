# Quality Gates

Four gates stand between a commit and a real customer. Each has one owner, one trigger and one sentence for failure.

| # | Gate | Blocks | Passes when | Owner |
|---|---|---|---|---|
| G1 | **The chain** | merging to `main`, and therefore deploying | `npm run ci` exits 0: typecheck, lint, 833 tests with the coverage floors, the build, 57 browser tests | CI |
| G2 | **The live-key guard** | the chain itself | no live key and no live flag is present in the environment | CI |
| G3 | **The health check** | the deploy | `/api/health` answers with the app and database up, after the migration has run | Render |
| G4 | **The owner's approval** | *anything reaching a customer* | an item in the queue is approved by the session holder | the person |

## What each gate is protecting

**G1 protects the product's promises.** The suite is not there to raise a number: the tests named after promises (one attempt one post, a paid customer never loses their file, no source no claim, the AI cannot resume itself) are the ones that must never be deleted to make a build pass.

**G2 protects the owner's money and their account.** A CI run has no business posting or charging. The guard is mechanical, not a policy in a document.

**G3 protects the deploy.** A migration that half-applied, or an app that boots but cannot reach its database, is worse than no deploy.

**G4 protects the business.** Nothing publishes, replies, lists or sells without the owner's approval. That gate is not in CI because it is not a technical check — it is the product.

## What would weaken a gate, and is therefore forbidden

| Weakening | Why it is refused |
|---|---|
| lowering a coverage floor | the floor is a promise, not a tuning knob |
| `--no-verify`, force-push to `main` | G1 becomes decoration |
| setting a live key in CI "just to test" | G2 exists for that exact typo |
| approving an item to "see if it works" in production | G4 is the only gate a human holds, and the one that matters most |

## The manual gate that CI cannot replace

Before the first real post and the first real rupee, `integration-test-instructions.md` is run once by hand, in order. It is the only way to prove the four external services are wired, and it is the reason the app says "not connected" rather than pretending.
