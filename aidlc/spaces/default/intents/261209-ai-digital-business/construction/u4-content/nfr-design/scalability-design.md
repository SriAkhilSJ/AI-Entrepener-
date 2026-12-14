# Scalability Design — U4 Content

Derived from `nfr-requirements/scalability-requirements.md`.

- **Content items (NFR18.1):** one indexed table; list by `(project_id, state, updated_at desc)`; 1,000 rows per project fixture proves bounded queries.
- **Plan size (NFR18.2):** plan pillars/calendar/campaigns are JSON arrays; validation caps calendar at 30 entries and pillars at 50; no join table needed for small lists.
- **Approval queue (NFR18.3):** owner-wide keyset cursor `(updated_at desc, item_id desc)` with limit 50; no OFFSET; next cursor returned.
- **Version history (NFR18.4):** approvals and authorizations are append-only rows keyed by item/version; old rows are marked Invalidated/Consumed, never deleted; a 100-version fixture stays under the same indexes.
- **Preview size (NFR18.5):** preview JSON validated under 200 KB before insert; media bytes are never in preview (only media ids/alt text).
- **No separate store:** everything stays in the same free Postgres; no vector or cache service.
