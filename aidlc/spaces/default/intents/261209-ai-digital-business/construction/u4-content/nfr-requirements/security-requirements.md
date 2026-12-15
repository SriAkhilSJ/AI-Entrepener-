# Security Requirements — U4 Content

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR21.1 | Tenant isolation | every read/write is project-scoped; another project's ContentItem/ReviewItem/Approval/Authorization is NotFound | two-project test on every repository function |
| NFR21.2 | Hash-bound approval boundary | approve/authorize/consume refuses stale hash/version, wrong project/action/subject/amount, non-Approved item or invalidated approval, or Paused project; consume revalidates approval/item/project transactionally even for previously issued authorization; only owner can approve | authorization tuple, consume revalidation and stale-after-edit/pause tests |
| NFR21.3 | No secret or payload leak | provider keys and secrets never in logs, errors or previews; captions/DM text and media bytes never in structured log fields | planted-key and log-shape test |
| NFR21.4 | Owner-only surface and CSRF | Approvals and review mutations require the owner session and same-origin write; no public signup or anonymous approval | route auth test |
| NFR21.5 | Media scoped through MediaStore | no cross-project media key is accepted in ContentItem/RenderJob; media read for another project is NotFound | media isolation test |
| NFR21.6 | Untrusted text escaped | model-written caption/preview text is stored as plain data and escaped when rendered; no HTML/script execution from content | XSS-shaped caption test |
| NFR21.7 | No public action from U4 | U4 has no code path calling Instagram, payment provider or DM sender; it only issues an Authorization for the owning unit | code-scan/module-graph test |
