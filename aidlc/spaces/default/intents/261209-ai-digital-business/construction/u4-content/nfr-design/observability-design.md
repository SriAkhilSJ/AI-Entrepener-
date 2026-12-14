# Observability Design — U4 Content

- `content.render` — projectId, contentItemId, format, renderer (`local|canva|gemini_omni`), status, mediaCount, durationMs, provider/model when remote, costActualMinor when provided, failureReason code when failed. Never media bytes or caption.
- `content.evaluate` — projectId, contentItemId, version, contentHash, passed, criteria scores (hook/relevance/brand/quality/cta), failureReasons codes, provider, model, durationMs, costActualMinor.
- `review.item_submitted` — projectId, itemId, kind, version, contentHash, evaluationId.
- `review.approved` — projectId, itemId, kind, version, contentHash, approvalId, scheduled (boolean).
- `review.rejected` — projectId, itemId, kind, version, contentHash, reasonCode (`OWNER_REJECTED`); never the reason text if it could contain private content? Store reason in DB; log only code and length.
- `review.edited` — projectId, itemId, kind, previousVersion, newVersion, newContentHash, invalidatedApprovalId if any.
- `review.authorization_issued` — projectId, authorizationId, approvalId, action, subjectId, version, expiresAt; no amount? amountMinor is money not secret; include amountMinor for refund/over_cap audit.
- `review.authorization_consumed` — projectId, authorizationId, approvalId, action, subjectId, consumedAt.
- Refusals logged with code: `APPROVAL_STALE`, `APPROVAL_SCOPE_MISMATCH`, `APPROVAL_NOT_ACTIVE`, `PROJECT_PAUSED`, `RENDER_FAILED`, `EVALUATION_FAILED`, `AUTHORIZATION_CONSUMED`, `AUTHORIZATION_EXPIRED`.
- Audit: every submit/approve/reject/edit/authorization issue/consume appends a U1 audit entry in the same transaction; audit never carries caption/DM text.
- Surfaces: structured logger events above, U1 audit page and existing `npm run ops -- status`; no new dashboard service.
