# Skill Matrix & Gap Analysis

Upstream inputs: `scope-document.md`, `intent-backlog.md`, `feasibility-assessment.md`.

## Evidence classification

- **Verified findings:** roles and team size from `team.md` and owner answers in `team-formation-questions.md`; repo stack from `feasibility-assessment.md` (package.json inspection).
- **Estimates:** proficiency levels and gap severity are qualitative judgements.
- **Assumptions:** OpenCode and ChatGPT capabilities cover the listed skills with documentation and a spike for the gap.
- **Recommendations:** actions and owners are proposed for the owner to confirm.
- **Unknowns:** actual time for the Instagram/Meta API spike and Razorpay onboarding.

## Required skills vs available (owner Q3 answer B)

| Skill | Required for | Owner | OpenCode (AI) | ChatGPT (Director) | Gap / note |
|---|---|---|---|---|---|
| Product judgement and prioritisation | Scope, gates, offer/price | Strong | Supports | Reviews | None |
| Next.js 15 / React 19 / TypeScript | Implementation | — | Strong | — | None (existing repo) |
| Drizzle ORM / Postgres-PGlite | Data model, persistence | — | Strong | — | None (existing repo) |
| AI prompt and content generation | Captions, images, carousels, self-evaluation | — | Strong | Supports | None; cost caps apply |
| Instagram / Meta Graph API integration | Publishing, insights, limits | — | Partial | Partial | **Gap — owner confirmed (Q3 B); plan extra time and a spike** |
| Razorpay payments | Payment link/checkout, webhook, reconciliation | — | Partial | Supports | Small gap; docs-driven |
| QA and testing (Vitest/Playwright) | Approval, publish, money paths | — | Strong | Reviews | None (existing test suite) |
| Delivery coordination / backlog | Proto-units, sequencing | Weak (non-technical) | Supports | Reviews/decides | Covered by Director and AI agent |
| Regulatory awareness (DPDP, Meta policy) | Privacy and compliance design | — | Partial | Supports | Small gap; docs review in spike |

## Gap analysis (owner Q3 B: genuine gap in Instagram/Meta API experience)

| Gap | Severity | Remediation (recommendation) | Owner | When |
|---|---|---|---|---|
| Instagram Login / Meta app setup and publishing flow | Medium–High | Time-boxed spike before the walking skeleton: create Meta app, confirm professional account + Instagram Login route, read `content_publishing_limit`, test container → publish → error handling or a documented stub if credentials are not yet available | OpenCode + owner (credentials) | Before PU-09 walking skeleton |
| Meta App Review / access-level rules | Low–Medium | Document Standard vs Advanced access and confirm Standard suffices for the owner's own account | OpenCode | During spike |
| Razorpay integration | Low–Medium | Use payment link/checkout; verify webhook signature; 2% + GST fee handling | OpenCode | Before PU-06 |
| DPDP-aware data handling | Low | Minimal data, consent notice, access control and logs; review before May 2027 | OpenCode + Director | Design stage |

## Training / onboarding (recommendation)

- Short written notes in the repo (or playbook) for: Meta app and Instagram Login setup, `content_publishing_limit` check, Razorpay test vs live keys, and the existing test commands (`npm run test`, `npm run typecheck`, `npm run lint`, `npm run build`).
- Reuse the stub seams for model, Instagram and payment clients so tests never call live services (`team.md` Testing Posture).

## Coverage check against the scope backlog

| Proto-unit | Required skill | Covered? |
|---|---|---|
| PU-01 Accounts, keys & connections | Meta app/Instagram Login, Razorpay, model API | Spike covers Meta; Razorpay docs |
| PU-02 Approval queue & permissions | Next.js/TS, Drizzle | Yes |
| PU-03 Research & offer | AI generation, sources | Yes |
| PU-04 Content creation & self-evaluation | AI generation, repo stack | Yes (no audio/motion reels in v1) |
| PU-05 Publishing & measurement | Instagram Graph API | Gap — spike before PU-09 |
| PU-06 Payment & delivery | Razorpay | Small gap — docs-driven |
| PU-07 Evidence-based change & playbook | Product judgement, data | Yes |
| PU-08 Cost guardrails | Metering, caps | Yes |
| PU-09 Walking skeleton | All of the above | Gated by the spike |
| PU-10 Later nice-to-haves | — | Deferred |
