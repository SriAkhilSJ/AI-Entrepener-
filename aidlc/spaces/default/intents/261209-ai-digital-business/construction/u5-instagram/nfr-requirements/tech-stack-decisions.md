# Tech Stack Decisions — U5 Instagram

| ID | Decision | Alternatives considered | Why |
|---|---|---|---|
| NFR28.1 | Instagram API behind the `InstagramClient` interface (C10) with a production adapter and a stub seam; webhooks follow C12; tests never make live Instagram calls | calling Instagram directly from routes/workers; live API tests | NFR8/NFR11 provider-switch and stub-seam requirement; free tier; secrets stay on the server |
| NFR28.2 | HTTP calls use built-in `fetch` with `AbortController` 30 s timeout; webhook signatures use Node `crypto` HMAC-SHA256 with `timingSafeEqual` over raw body | paid SDKs; non-timing-safe string compare | no new paid dependency; exact C12 verification and timeout |
| NFR28.3 | Storage in the same Postgres via Drizzle with a U5 migration; tests on PGlite; scheduled publish/insight jobs use the U2 job runner and `POST /api/tick` drain | separate queue or object store; live polling loop | free tier, one deployable, existing job semantics |
| NFR28.4 | Reuse existing seams unchanged: shared `contracts/v1` canonical hashing, U4 `approvalGate` (`authorize` + `consumeAuthorization`), U1 `InstagramConnection`/Vault, U2 `MediaStore`, U2 `MetricsPort` | re-implementing hashing or authorization in U5 | one hash/authorization implementation prevents stale-content and drift bugs |
| NFR28.5 | Webhook route at `/api/webhooks/instagram` in the same Next.js deployable; no paid service, no recurring fee, no separate Instagram hosting | serverless function per webhook on a paid platform | budget constraint (₹100–500 one-time, free hosting in v1) |
| NFR28.6 | Rendering remains U4's responsibility; U5 consumes rendered media in U2 MediaStore and never re-renders or replaces approved media | rendering inside U5 | keeps approval hash bound to the exact approved media payload |
| NFR28.7 | U5 makes no direct ProviderHub/model call and books no provider spend; DM reply drafting is delegated to U3/U4 through ProviderHub/Ledger reservation (C4/C5), and U5 only persists the resulting draft/approved response and sends after the U4 approval/authorization gate | drafting model calls inside U5; un-reserved provider call | backs NFR4 N/A for U5: no billable call originates in U5 and any drafting spend is reserved by U2 |

Constraints stand: no paid service, no recurring fee, one Instagram professional account per project, no live external calls in tests.
