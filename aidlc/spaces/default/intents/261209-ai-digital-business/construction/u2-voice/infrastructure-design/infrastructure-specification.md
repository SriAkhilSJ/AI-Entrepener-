# Infrastructure Specification — u2-voice

**This unit adds no host, no service and no bill.** It runs inside u1's one deployable and uses the stack already chosen. What it adds at the infrastructure level is exactly three things: a public bucket, one secret, and an outbound dependency.

## Sources

- `../nfr-design/performance-design.md` — the bounds these resources must satisfy (45 s publish, detached read, one in-flight read).
- `../nfr-design/security-design.md` — the token's journey and the redaction boundary these settings protect.
- `../nfr-design/logical-components.md` — the five modules this adds to the deployable.
- `inception/domain-design/components.md` — the Publisher component and its external dependency on the Instagram Graph API.
- `../functional-design/functional-spec.md` — the publish and read workflows that use these resources.

## 1. What changes

| # | Resource | Change | Free? | Notes |
|---|---|---|---|---|
| 1 | Cloudflare R2 | **a second bucket**, `posts-public`, with public read on `posts/` and no list permission | yes (10 GB free) | the private product bucket stays private and unchanged |
| 2 | Render web service | **one new environment variable**, `TOKEN_ENCRYPTION_KEY`; no new instance, no new region | yes | a missing key stops the app at boot with a plain sentence rather than failing per request |
| 3 | Cloudflare Worker (the clock) | **no change** — the same 5-minute tick calls the same `/api/tick` | yes | a second clock would mean double posts |
| 4 | Postgres | **two new tables** (`AccountLink`, `Publication`) and one (`ConnectionCheck`) via the existing Drizzle migration | yes, inside 0.5 GB | no new database |
| 5 | Outbound network | **egress to `graph.instagram.com`** | yes | the only new outbound destination; 20 s timeout per call |
| 6 | GitHub Actions | **CI gains a stub-based platform suite**; no live calls, no new secret | yes | the existing workflow, more steps |

## 2. What deliberately does not change

- **No new host.** A second Render service would double the cold-start surface and the free-tier quota.
- **No queue, no worker, no cron.** The clock is u1's, and this unit is called by it.
- **No container.** The deployable is the same Next.js app.
- **No webhook endpoint.** The platform never calls us (S28), so there is no inbound surface to secure.
- **No CDN in front of the public bucket.** R2's own public host is enough for three images a day.

## 3. The public bucket, precisely

| Setting | Value | Why |
|---|---|---|
| Name | `posts-public` | separate from product files, on purpose |
| Public access | read on `posts/*` only | the platform fetches the image anonymously |
| List | **disabled** | nobody can enumerate the bucket |
| Object name | `posts/<32 hex>.jpg` from a CSPRNG | 128 bits of unguessability (S24) |
| Upload | from the app with a scoped token | the app, not the owner, moves the file |
| Retention | images are not deleted while their post exists | a published post must not lose its image |
| Max object size | 2 MB, enforced at upload | keeps the year inside the free tier (CO2) |
| Content type | `image/jpeg` only | nothing else is rendered |

## 4. Environments

There is one environment: production. The project's team practice says so (no staging at this scale). The differences that matter to this unit:

| Concern | Production | Local |
|---|---|---|
| Platform | the real Instagram Graph API | a stub; **no live call is ever made in tests or in CI** |
| Token | the owner's, encrypted with the deployed key | a fixture token, encrypted with a throwaway key |
| Public images | the R2 public bucket | a local static directory served by the test server |
| Database | Neon/Supabase Postgres | PGlite (u1's choice) |

## 5. Secrets and their handling

| Secret | Where it lives | Who can read it | Rotation |
|---|---|---|---|
| `TOKEN_ENCRYPTION_KEY` | Render environment, set once | the app process only | rotating it invalidates the stored token by design; the app then asks for the token again |
| the Instagram token | `AccountLink.tokenCiphertext`, encrypted | the publish/read/connection-check paths, in memory | the owner pastes a new one at any time |
| `R2_PUBLIC_BASE_URL` | Render environment | the app | changes only if the bucket moves |
| R2 upload credentials | Render environment, scoped to `posts-public` writes | the app | standard |

**The Instagram token never sits in an environment variable.** It must be revocable from the app by someone who is not reading a deployment dashboard.

## 6. Failure modes at the infrastructure level

| Failure | What the owner sees | What still works |
|---|---|---|
| Render cold start | nothing; the queue was already loaded | the stored queue, the history, the settings |
| R2 unreachable | "the image isn't reachable" on that card, held | everything else |
| Postgres unreachable | the existing database banner from u1 | no publish attempts are made at all |
| Instagram unreachable | "waiting for the Instagram connection", held | the queue, the history, the settings |
| Missing encryption key at boot | the app refuses to start, one sentence naming the variable | nothing — deliberately |
| Free-tier limit on Render's hours | the tick keeps the service warm; a 30-minute gap raises u1's heartbeat banner | the app when awake |

## 7. Cost statement

| Item | Monthly |
|---|---|
| Render free web service | ₹0 |
| Cloudflare R2 (public bucket, ~400 MB projected) | ₹0 |
| Instagram Graph API | ₹0 |
| Cloudflare Worker (the clock, unchanged) | ₹0 |
| **Total added by this unit** | **₹0** |

NFR6 holds: nothing here can produce an invoice.
