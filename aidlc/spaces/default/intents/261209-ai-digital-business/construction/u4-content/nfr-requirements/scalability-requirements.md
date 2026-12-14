# Scalability Requirements — U4 Content

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR18.1 | Content items per project | up to 1,000 stored; list/index by (projectId, state, updatedAt) | 1,000-row fixture test |
| NFR18.2 | Plan horizon | 30 calendar entries and 50 pillars accepted per plan | fixture test |
| NFR18.3 | Approval queue | cursor-paginated across all owner projects, max 50 per page, no OFFSET scan | pagination fixture test |
| NFR18.4 | Version history | approvals and authorizations retained per item version; one active approval per version | 100-version fixture test |
| NFR18.5 | Preview payload | content preview under 200 KB so queue reads stay bounded | size test |
