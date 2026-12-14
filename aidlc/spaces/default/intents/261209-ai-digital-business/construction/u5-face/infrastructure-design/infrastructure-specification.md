# Infrastructure Specification — u5-face

**This unit adds nothing.** No host, no bucket, no secret, no table, no dependency. It reads what the other four wrote and renders it. That is the whole infrastructure story, and it is deliberate: the last unit to ship is the one least able to break the stack.

**Sources:** `../nfr-design/{performance-design,security-design,logical-components}.md`, `../functional-design/functional-spec.md`, `inception/domain-design/components.md` (InsightBoard — this unit and nothing else).

## 1. What changes

| # | Resource | Change | Free? |
|---|---|---|---|
| 1 | Render web service | none — the same deployable serves `/` and `/settings` | yes |
| 2 | Postgres | **no migration**; reads existing tables only | yes |
| 3 | Cloudflare / R2 | none | yes |
| 4 | GitHub Actions | the dashboard's e2e and the first-paint budget join the existing step | yes |
| 5 | Environment variables | **none new** | yes |

## 2. What it deliberately does not add

- **No chart service, no analytics SDK, no telemetry.** The numbers come from the database.
- **No export storage.** The file is streamed to the browser and never written server-side.
- **No caching layer.** Four indexed reads beat a cache with an invalidation bug.

## 3. The one budget that matters

`/` must be usable in 3 seconds on a phone over mobile data. That is a property of four indexed reads and a client bundle that stays where u1 left it — not of any infrastructure.

## 4. Failure modes

| Failure | Owner sees |
|---|---|
| database unreachable | one banner; no numbers shown |
| an embed fails | that block's skeleton with one sentence; the rest of the page is intact |
| the run trigger fails | one sentence; the queue is unchanged |
| the export fails mid-stream | the download aborts with a sentence; no partial file is kept anywhere |

## 5. Cost

₹0. This unit cannot produce an invoice, and it cannot slow the others down: it adds no job and no call.
