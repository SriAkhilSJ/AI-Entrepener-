# Logical Components — u2-voice

The unit is one module inside the one deployable, built from five small parts. Each has one job, and the boundary between "talks to the platform" and "knows what an approval means" is the important one.

```
src/foundation/voice/
├── registration.ts        registers publish + read with u1's clock
├── publish.ts             the publish handler: body check → image check → call → report
├── read.ts                the read handler: reconcile → comments → reach
├── connection.ts          connect, re-authorise, disconnect, state words
└── platform/
    ├── credentials.ts     decrypt (the only decrypt), connection checks
    ├── client.ts          fetch with timeouts, redirects refused, error mapping
    └── shapes.ts          the platform's request and response shapes, zod-checked
```

| Part | Responsibility | Depends on | Never |
|---|---|---|---|
| `registration` | registers `publish` and `read`; registers nothing else | u1's registry | takes work, holds state, calls the platform |
| `publish` | one item, one call, one truthful report | `platform`, u1's C2 | re-checks rules, takes an item, retries itself |
| `read` | reconcile stranded publications, then read comments and reach | `platform`, u1's C21 | changes a queue item's state |
| `connection` | the three words, the token's lifecycle, the banner's sentence | `platform/credentials` | returns a token anywhere |
| `platform/client` | HTTP and error mapping | nothing but `fetch` | knows about queue items or approvals |
| `platform/credentials` | encrypt, decrypt, verify a token | `node:crypto` | logs, returns, or caches |

## How it plugs into u1

| Direction | Contract | Call |
|---|---|---|
| u1 → u2 | C10 | `registerJob(registry, 'publish', …)`, `registerJob(registry, 'read', …)` |
| u1 → u2 at publish time | C1 already consumed; the handler is called with `{attemptId, item, at}` | — |
| u2 → u1 | C2 | `recordPublishResult({queueItemId, attemptId, ok, platformPostId?, failure?, at})` |
| u2 → u1 | C6b | `hold({queueItemId, reason, at})` for a pre-call refusal |
| u2 → u1 | C21 | `publishFact({eventId, kind, payload, at})` for comments and reach |
| u2 → u1 | C12 | one activity line per platform action |

## Deliberate omissions

| Not built here | Where it lives |
|---|---|
| drafting a caption or a reply | u3 |
| rendering a product cover | u4 |
| charts, export | u5 |
| the queue's state machine, the attempts, the schedule | u1 |
| the guardrail rules | u1 |

The test for this boundary is simple and mechanical: if a file in `voice/` imports a queue transition, a guardrail rule, or the model client, the boundary has been broken.
