# Tech Stack Decisions — U2 Runtime

| ID | Decision | Alternatives considered | Why |
|---|---|---|---|
| NFR8.1 | Providers behind typed interfaces (`complete`, `generate`, `search`, `render`) | direct SDK calls from agents | the stub seam is what makes offline tests and provider switching possible (NFR11) |
| NFR8.2 | One Postgres transaction for reserve/settle | an external ledger service | free tier, and a second service would need its own consistency story |
| NFR8.3 | Jobs in Postgres with a leased worker tick | Redis queue; a hosted queue | no paid service; the job table is also the visible status |
| NFR8.4 | Supabase Storage through a signing layer | public bucket; local disk | private by default and project-scoped keys |
| NFR9.1 | Money in integer paise | floats | no rounding drift in the books |
| NFR11.1 | Provider selection from `ProviderConfig` data, not code branches | a switch statement per provider | switching by configuration is the requirement |
| NFR10.2 | Quality scores stored per provider and capability | an in-code ranking | the score must be measured, not asserted |

The team's constraints stand: no paid service, no recurring fee, one owner account. Every choice above is reversible behind the interface except the database, which is the one to revisit if the free tier is outgrown.
