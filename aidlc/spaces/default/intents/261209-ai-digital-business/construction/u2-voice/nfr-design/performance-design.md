# Performance Design — u2-voice

How the budgets in `nfr-requirements/performance-requirements.md` are actually met. No new infrastructure: everything here rides u1's tick and u1's database.

**Sources:** `../functional-design/functional-spec.md` (the publish and read workflows, §2 and §5), `../functional-design/rules.md` (BR2.5, BR3.1, BR4.2), `nfr-requirements/performance-requirements.md`.

## Traceability IDs

| Inception NFR | Where this design answers it |
|---|---|
| NFR1.1 | `security-design.md` §1–§2 |
| NFR2.1 | §4 (cursors and reconciliation) |
| NFR3.1 | §1 (the publish path, bounded twice) |
| NFR3.2 | §3 (reads detached from the page) |
| NFR3.3 | §2 (the tick stays short) |
| NFR4.1 | `security-design.md` §2 (the redaction boundary) |
| NFR5.1 | `logical-components.md` §"How it plugs into u1" |
| NFR6.1 | §5 (capacity arithmetic) |
| NFR7.1 | §5 (capacity arithmetic) |

## 1. The publish path, bounded twice

| Stage | Bound | Mechanism |
|---|---|---|
| our work around one publish | 150 ms (PF3) | no template work, no image work: the image is already in the bucket, the caption is already approved |
| image reachability (`HEAD`) | 3 s (PF4) | timeout + no redirects (S25) |
| one platform call | 20 s (PF2) | `AbortSignal.timeout(20_000)` on every `fetch` |
| a two-call post | 45 s (PF5) | the tick's publish loop is sequential, so a hung item delays only itself and the pass, never another item's call |

**One item, one budget.** The handler never retries inside itself; a second attempt is a second attempt, with its own id, or it does not happen.

## 2. The tick stays short

u1's tick already bounds itself at 2 s of maintenance (PF4 in u1). This unit adds platform time only, and only for items the clock actually collected:

- at most one item per tick is published (u1's `takeApproved` returns one);
- the publish loop runs after u1's transaction commits, so a slow platform never holds a database transaction open (u1's design, unchanged here);
- if the platform is slow, the tick's *other* work (read) still runs, because the publish loop is bounded at 45 s and the read has its own 30 s.

**What is deliberately not done:** no parallel publishes. Two posts at once is two chances to hit a rate limit and one chance to interleave a duplicate.

## 3. Reads, detached from the page

The dashboard must render in 3 s (NFR3). A read can take 30 s (PF6). Those cannot both hold if the page waits.

**Design:** the dashboard renders from stored facts, then asks for a refresh. The refresh is fired after the response is on the wire (`after()` in Next), so:

- the page's 3 s budget is untouched (PF6b);
- the read still happens on the tick's hourly schedule, which is the normal path;
- a dashboard-triggered read and an hourly read never overlap: one in-flight read per process, guarded by an in-memory flag, because two concurrent reads double the rate-limit exposure.

## 4. Cursors, not scans

| Query | Access path | Bound |
|---|---|---|
| comments since last read | `AccountLink.lastCommentReadAt` + index on `Comment.seenAt` (u1's table) | one page, newest first |
| reach due | `Publication.state = 'posted'`, ordered by `lastReachReadAt` | at most 20 per invocation (PF9) |
| stuck publications | `Publication.state = 'pending'` + index on `attemptedAt` | exact scan, no full table read |

The reconciliation pass (BR2.6) runs first in every read invocation, so a crashed publish is closed within an hour even if nothing else happens.

## 5. Capacity arithmetic

| Item | Volume | Size | Per year |
|---|---|---|---|
| Publication rows | ~3 posts/day | ~300 B | ~330 KB |
| ConnectionCheck rows | ~1/day | ~200 B | ~73 KB |
| Post images (public bucket) | 3/day, ≤2 MB each | ≤2 MB | worst case ~2.2 GB |

The image figure is the one that could break the free tier, so CO2 caps each render at 2 MB and 1080×1350, and the renderer refuses a larger result rather than storing it. At the projected real size (a template image is typically 150–400 KB) the year is ~400 MB.

## 6. What would make this design wrong

- Publishing more than one item per tick: the 5-minute promise then competes with itself.
- Reading reach for every post on every tick: the rate limit, not the clock, becomes the constraint.
- Rendering images on the publish path: a 45 s publish budget becomes a 60 s one, and a slow render fails a post that was approved.
