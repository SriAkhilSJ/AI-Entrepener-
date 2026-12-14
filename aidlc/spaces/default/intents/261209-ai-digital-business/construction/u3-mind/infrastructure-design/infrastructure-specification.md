# Infrastructure Specification — u3-mind

**This unit adds no host, no queue, no worker and no bill of its own.** It runs inside u1's deployable, is called by u1's clock, and its only new infrastructure facts are two secrets and one outbound destination.

**Sources:** `../nfr-design/performance-design.md`, `../nfr-design/security-design.md`, `../nfr-design/logical-components.md`, `../functional-design/functional-spec.md`, `inception/domain-design/components.md` (FounderMind).

## 1. What changes

| # | Resource | Change | Free? | Notes |
|---|---|---|---|---|
| 1 | Render web service | **two environment variables**: `MODEL_API_KEY`, `MODEL_ENDPOINT`; no new instance | yes | the model id is a setting, not code |
| 2 | Cloudflare Worker (clock) | **no change** | yes | 04:00 and 05:00 are the same 5-minute tick |
| 3 | Postgres | **four new tables** (`run`, `playbook_entry`, `weekly_analysis`, `plan_change`, `stop_loss_state`) via an additive migration | yes, inside 0.5 GB | no new database |
| 4 | Cloudflare R2 | **uses u2's public bucket** for rendered post images | yes | same bucket, `posts/` prefix, u2's rules |
| 5 | Outbound network | **egress to the model provider's endpoint**, and to allowlisted publisher hosts for source checks | yes | two destinations, both explicit |
| 6 | GitHub Actions | **CI gains a model stub suite**; no live model call, no key | yes | the existing workflow |

## 2. What deliberately does not change

- **No second clock, no queue service, no container.** The 04:00 run is u1's tick calling a handler.
- **No vector database, no embeddings store.** The playbook is arithmetic over facts, not a similarity search. A vector store would add a service, a bill, and a thing to go stale.
- **No separate GPU or local model.** The owner's computer is not part of production.
- **No scheduler lock service.** One run a week is guarded by a row, not by a distributed lock.

## 3. Environments

One environment, production, as the team's practice says.

| Concern | Production | Local / CI |
|---|---|---|
| model | the real provider, keyed | a stub returning fixed drafts and a fixed analysis sentence; **no live call** |
| source checks | the allowlist, real `fetch` | the same allowlist, but `fetch` stubbed with recorded fixtures |
| images | u2's public bucket | a local directory |
| database | Neon/Supabase | PGlite |

## 4. Secrets

| Secret | Lives in | Who can read it | Rotation |
|---|---|---|---|
| `MODEL_API_KEY` | Render environment | the model client only | rotate at the provider, redeploy; a run in flight fails and is recorded, no run is half-billed |
| `MODEL_ENDPOINT` | Render environment | the model client | change to switch provider, no code change |
| the publisher allowlist | configuration file in the repo | anyone (it is not a secret) | a pull request |

The owner's niche, the comments and the drafts are **not** secrets, but they are theirs: they leave the server only to the model provider (S40).

## 5. Cost statement

| Item | Monthly |
|---|---|
| Render free web service | ₹0 |
| Model API at the projected 4,000 tokens/day | ~₹30, inside the ₹500 lifetime cap |
| Cloudflare Worker, R2, Postgres, GitHub Actions | ₹0 |
| **Total added by this unit** | **~₹30/month, capped at ₹500 lifetime** |

NFR6 holds because the only spend is bounded twice and visible on the settings screen.

## 6. Failure modes

| Failure | Owner sees | Still works |
|---|---|---|
| model provider down | "the AI couldn't reach its model today" in Activity; the run is `failed` | the queue, the history, publishing |
| model slow | the run hits its 45 s per-call timeout or the 50 min hard stop, recorded as failed | everything already queued |
| provider key rejected | one sentence naming it, no retry storm | the app; the owner fixes the key |
| source allowlist host down | the draft is dropped with "the source didn't open" | everything else |
| lifetime cap reached | the run is refused with the sentence naming the ₹500 limit | the app, the history, the pause summary |
| Render cold start at 04:03 | the tick still runs; the run starts a few minutes late and completes before 05:00 | the nightly promise |
