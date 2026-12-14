# CI Configuration

One repository, one branch (`main`), one deployable, one runner. `.github/workflows/ci.yml` is the whole of it.

## 1. Triggers

| Trigger | What runs |
|---|---|
| every push to any branch | the full chain |
| every pull request into `main` | the full chain |
| manual (`workflow_dispatch`) | the full chain |

Nothing runs on a schedule: there is no nightly job, because a nightly job on a free tier is a nightly failure nobody reads.

## 2. The chain, in order

| Step | Command | Why it is in this position |
|---|---|---|
| 1 | `npm ci` | a lockfile install, reproducible |
| 2 | **live-key guard** | refuses the run if `RAZORPAY_LIVE` or `INSTAGRAM_LIVE` is set, or any live key is present |
| 3 | `npm run typecheck` | the cheapest failure first |
| 4 | `npm run lint` | seconds, and it catches dead code before tests do |
| 5 | `npm run test:shop:no-live` | the guard's own suite — proves the refusal works |
| 6 | `npm run test:coverage` | 833 tests, with the 80/80/80/75 floors |
| 7 | `npm run build` | a build that only fails in production is the worst kind |
| 8 | `npm run test:e2e` | 57 browser tests, one browser, one worker |

## 3. What CI must never do

| Never | Because |
|---|---|
| call Instagram, Razorpay or the model provider | it would post publicly or spend the owner's money on every push |
| hold a live credential | the guard above exists to make this impossible by accident |
| deploy from a branch other than `main` | one branch, one truth |
| run longer than about 15 minutes | the chain takes ~12; a slow gate gets bypassed |

## 4. Caching and cost

| Item | Approach |
|---|---|
| npm download cache | GitHub's built-in `actions/setup-node` cache, keyed on the lockfile |
| Playwright browsers | cached on the Playwright version |
| minutes | ~12 minutes per push; private-repo free tier is 2,000 minutes a month, so roughly 160 pushes |

## 5. The guard that makes the rest safe

A build without `RAZORPAY_LIVE=1` refuses to create a live order, and without `INSTAGRAM_LIVE=1` refuses to construct a live Instagram client. Compile-time defaults are the stub; the flag is the only way to reach a real service. CI runs with neither, so a compromised runner still cannot post or charge.
