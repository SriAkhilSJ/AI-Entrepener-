# Architecture Decisions (ADRs)

## ADR-1 — One modular monolith

**Context:** The full platform must run on free hosting, with one database and no paid services.
**Decision:** One deployable containing the 18 components, separated by module boundaries rather than network calls.
**Consequences:** Simple deploy, one transaction boundary, one audit trail. Scale is vertical and per-process; a later split must preserve the component contracts.
**Alternatives rejected:** Microservices (operational cost, free-host limits); Python/FastAPI beside Next.js (two services on one free tier).

## ADR-2 — Tenancy by project_id on every record

**Context:** A project is an independent business; one leak is unacceptable.
**Decision:** `project_id` on every project-owned table; repositories require it; every query, job and file path is scoped; isolation is tested (AT32).
**Consequences:** Multi-project is structural, not a UI filter. A missing scope is a test failure.
**Alternatives rejected:** Separate databases per project (free-tier limits); row-level security alone (PGlite parity risk).

## ADR-3 — ProviderHub: quality first, finance second

**Context:** The owner wants the best output, not the cheapest; the caps are guards.
**Decision:** Every external capability (model, video, image, search, renderer) sits behind an interface; the best available provider is chosen per task; a cheaper one is used only on an equal-or-higher quality score; switching is configuration.
**Consequences:** No vendor lock-in; quality is measurable; a provider outage affects one task. More provider code to test.
**Alternatives rejected:** Hard-coding one provider (fragile, contradicts quality-first); choosing by cost alone (the rejected approach).

## ADR-4 — Local rendering is the guarantee; Canva is conditional

**Context:** Canva's API entitlement is not proven; content must always be produced.
**Decision:** A local renderer (frames + timed text + audio, SVG→PNG) is the guaranteed path. Canva is preferred when OAuth, entitlement and export testing pass. Gemini Omni 1.2 Flash is optional and budget-approved.
**Consequences:** Content never blocks on Canva; quality can improve when Canva is available. AT38 proves the Canva-disabled path.
**Alternatives rejected:** Canva-only (single point of failure); no video (misses the scope).

## ADR-5 — Money is provider-confirmed and idempotent

**Context:** The AI must never invent revenue.
**Decision:** A sale exists only after a signed provider webhook; the provider payment id is unique; a replay cannot create a second sale; refunds reverse the named sale; estimates are never revenue.
**Consequences:** A reliable ledger; delivery and refund states are explicit. Webhook signatures and idempotency are mandatory.
**Alternatives rejected:** Client-side confirmation (spoofable); estimated revenue (forbidden by the owner's rules).

## ADR-6 — Approval is versioned by content hash

**Context:** An approved item that changes after approval must not publish.
**Decision:** An approval binds to the item's content hash. Any edit to caption, disclosure, price, link, listing or DM response invalidates it and returns the item to Waiting.
**Consequences:** The approval boundary is mechanical; the UI must show the version being decided.
**Alternatives rejected:** Approve-once per item (publishes changed content); approval by row id only (no version).

## ADR-7 — Async jobs in Postgres, no Redis

**Context:** Long jobs (research, render) must not block a request; free hosting has no broker.
**Decision:** Jobs live in Postgres with a worker tick; a request returns a visible status within 60s; jobs carry progress, timeout, failure and retry. One worker per project, leased.
**Consequences:** No extra service; at-least-once delivery needs idempotency. Throughput is bounded by the free tier.
**Alternatives rejected:** Redis/queue broker (cost, M2); synchronous long requests (timeouts).

## ADR-8 — Per-project Instagram connection, encrypted

**Context:** Each project needs its own account; the token is the crown jewel.
**Decision:** One `AccountLink` per project; the token is encrypted at rest (Vault), never logged, and the connection exposes connected / expiring / reconnecting / failed states.
**Consequences:** Isolation extends to credentials; reconnect is a first-class flow.
**Alternatives rejected:** One shared token (cannot isolate); token in config (leaks).

## ADR-9 — Search: SearXNG primary, DuckDuckGo supplementary

**Context:** DuckDuckGo's Instant Answer API does not return full web results.
**Decision:** SearXNG (or another supported web-search) is primary; DuckDuckGo Instant Answers is supplementary. A factual claim needs a fetched source.
**Consequences:** Real sources; an optional self-hosted dependency.
**Alternatives rejected:** DDG-only (no full results); a paid search API (M2).

## ADR-10 — Caps: portfolio lifetime, per-project daily, reserved

**Context:** ₹500 is the only hard stop; quality must not be silently downgraded.
**Decision:** ₹500 lifetime across the portfolio; ₹10/day per project; a reservation is taken atomically before a call. At a cap: wait, authorize one over-cap operation (audited), or raise the cap (separate audited setting). A one-off does not change the default or unblock others.
**Consequences:** No overspend under concurrency; the owner decides investment; no silent downgrade.
**Alternatives rejected:** Check-then-call (race); per-project lifetime (multiplies the cap).

## ADR-11 — One owner account, two builders

**Context:** Two people build; the product has one owner.
**Decision:** One owner account; the second person works through branches and pull-request reviews, not an app login.
**Consequences:** Clear accountability; no multi-user auth in v1.
**Alternatives rejected:** Two app users (breaks M3); shared login (no accountability).

## ADR-12 — Append-only audit, privacy with finance retention

**Context:** Every public action needs a reason; customer data must be deletable.
**Decision:** Chronicle is append-only. A deletion removes or anonymizes PII but retains the sale, refund and profit figures the business needs, and records the request.
**Consequences:** Auditable history; a defensible deletion rule.
**Alternatives rejected:** Hard-delete everything (breaks finance); keep everything (privacy risk).
