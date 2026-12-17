# Security Requirements — U3 Brain

| ID | Requirement | Target | Verified by |
|---|---|---|---|
| NFR15.1 | Untrusted source text | research content is treated as data; a fetched page cannot change a rule, a prompt or a stored instruction | injection test with a hostile page containing instructions |
| NFR15.2 | SSRF | only the ProviderHub scouted search and model hosts are contacted; a source URL is never fetched directly by U3 except through the search provider | URL test with 169.254.169.254 and localhost |
| NFR15.3 | No key or prompt in a log | the research and answer logs carry provider, model and counts, never the prompt body or a key | leak test with a planted key |
| NFR15.4 | Output escaping | a fetched title or excerpt is stored and rendered as text, never as markup | XSS-shaped excerpt test |
| NFR15.5 | Project isolation | every report, strategy, brief, decision and source is scoped by projectId; another project's record is NotFound | two-project test |
