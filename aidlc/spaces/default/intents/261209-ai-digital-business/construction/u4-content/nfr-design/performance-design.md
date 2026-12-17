# Performance Design — U4 Content

Derived from `nfr-requirements/performance-requirements.md`, `functional-design/functional-spec.md` and `contract-summary.md` (C6, C8, C9, C10).

- **Writes (NFR17.1, NFR17.5):** plan/item creation and approve/reject/edit/authorize are single short transactions on indexed keys; p95 target <= 300 ms create, <= 200 ms decision.
- **Async render (NFR17.2):** render is a U2 Job (kind `content_render`) returning 202 with job id within 60 s; the job runner executes the local or Canva render and updates RenderJob status. A request never blocks on rendering.
- **Queue (NFR17.4):** Approvals list is one owner-scoped query over `review_item` joined to projects, ordered by `updatedAt, itemId` with cursor pagination (50 per page), loading preview JSON inline; target p95 <= 500 ms for 4 projects / 50 items.
- **Evaluation (NFR17.3):** one ProviderHub reasoning call with stub seam; p95 <= 10 s; a failed evaluation never enters review.
- **Hashing (NFR17.6):** canonical sorted-key serialization plus Node `crypto.createHash('sha256')` over a 100 KB payload measured under 10 ms; no repeated full-table reads on each authorize.
- **Indexes:** `content_item(project_id, state, updated_at desc)`, `render_job(project_id, content_item_id)`, `content_evaluation(project_id, content_item_id, version, content_hash)`, `review_item(project_id, state, updated_at desc)`, `review_item(project_id, updated_at desc, item_id)` for owner queue, `approval(project_id, item_id, version, content_hash)`, partial unique active approval `(item_id, version, content_hash) WHERE state='Active'`, `authorization(project_id, approval_id)`.
