# Reliability Requirements — U4 Content

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR19.1 | Approval binds exact version and hash | approve with stale version or hash is refused APPROVAL_STALE; only current version becomes Approved | stale-approval test |
| NFR19.2 | Edit invalidation is atomic | an edit increments version, recomputes hash, invalidates active Approval and returns Waiting in one transaction | edit-invalidation test |
| NFR19.3 | Single-use authorization and lock order | consume transactionally revalidates tuple, Approval Active, item Approved same version/hash, project not Paused, consumedAt null, unexpired; all decision transactions use one global lock order (lifecycle_state -> content_item -> review_item -> approval -> authorization) so edit racing consume cannot deadlock; a retry revalidates from scratch; two concurrent consumers allow exactly one; stale-after-edit/pause, consumed/expired refused | concurrency, edit-vs-consume race and stale-after-edit/pause tests on real PGlite/Postgres |
| NFR19.4 | Evaluation gate | an item without a passed ContentEvaluation for its current hash cannot enter ReviewDesk | gate test |
| NFR19.5 | Local rendering guarantee | with Canva disabled or export failed, local rendering still produces a Reel-compatible MP4/H.264 video (not GIF) and PNG carousel slides (AT38); output container/codec/metadata verified; no silent quality downgrade to save cost | Canva-disabled and MP4 metadata tests |
| NFR19.6 | Reject requires reason and redraft reads it | reject without one-line reason refused; stored reason returned to next content run | reject/redraft test |
| NFR19.7 | Paused project hold | while Paused, approve/authorize/publish are refused and held true; on resume approved-but-unscheduled returns Waiting with Approval Invalidated | pause/resume test |
| NFR19.8 | Refund and DM hash checks | refund recomputes sha256('refund:<saleId>:<amountMinor>') and refuses mismatch; dm_reply hash is sha256('dm:v1:'+JSON.stringify({to,text})) | hash tests |
| NFR19.9 | No authorization bypass | authorize refuses APPROVAL_SCOPE_MISMATCH, APPROVAL_NOT_ACTIVE and APPROVAL_STALE; no action outside U4 bypasses ReviewDesk | route/repo test |
