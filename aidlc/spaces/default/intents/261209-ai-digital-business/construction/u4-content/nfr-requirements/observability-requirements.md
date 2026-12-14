# Observability Requirements — U4 Content

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR22.1 | Render event | `content.render` with projectId, contentItemId, format, renderer, status, mediaCount, durationMs, failureReason (if failed) — never media bytes or captions | log-shape test |
| NFR22.2 | Evaluation event | `content.evaluate` with projectId, contentItemId, version, contentHash, passed, criteria scores, failureReasons, provider, model, durationMs | log-shape test |
| NFR22.3 | Review lifecycle events | `review.item_submitted`, `review.approved`, `review.rejected`, `review.edited`, `review.authorization_issued`, `review.authorization_consumed` with projectId, itemId, kind, version, contentHash, actor owner/system, and reason code/refusal code; never caption or DM text | log-shape test |
| NFR22.4 | Refusal visibility | every refusal (APPROVAL_STALE, APPROVAL_SCOPE_MISMATCH, APPROVAL_NOT_ACTIVE, PROJECT_PAUSED, RENDER_FAILED, EVALUATION_FAILED) is logged with its code and counted in audit | test |
| NFR22.5 | Cost visible | evaluation/render provider actual cost from ProviderHub response is logged with provider and model; U2 Ledger records the charge | hub-stub test |
