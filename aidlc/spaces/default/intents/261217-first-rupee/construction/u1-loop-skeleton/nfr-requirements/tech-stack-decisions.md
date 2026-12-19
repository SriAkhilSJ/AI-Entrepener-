# NFR Requirements — Tech Stack Decisions (u1-loop-skeleton)

## Sources

- [requirements] `inception/requirements-analysis/requirements.md` (Tech Stack, NFR1–NFR7)
- [practices] `inception/practices-discovery/team-practices.md`
- [tech-stack] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/technology-stack.md`
- [components] `inception/domain-design/components.md`

## Tech stack decisions

U1 introduces **no new dependencies, frameworks, databases or infrastructure tools**. It reuses the existing approved stack and modules.

| Decision | Selection | Rationale |
|---|---|---|
| Language | TypeScript (strict) | Existing repo standard; `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch` |
| Framework | Next.js 15 App Router | Existing deployable; no new service or worker |
| Database | PostgreSQL (prod) / PGlite (tests/e2e) via existing Drizzle ORM | Single DB handle; no new schema or migrations in U1 |
| Testing | Vitest + Playwright + axe accessibility scans | Existing CI gate `npm run ci`; test-after posture; 80% coverage floor; no live external calls |
| External seams | Existing runtime stubs (Instagram, Razorpay, model provider, scheduler) | Deterministic integration tests; no live calls; no new seams introduced |
| UI tokens | Existing `src/app/console/console.css` and `src/ui/tokens.css` | No new component library or external fonts/icons |
| Hosting | Render free web service (prod); Vercel Hobby (previews) | Existing free-tier posture; no paid services |
| Linting | ESLint 9 flat config (Next core-web-vitals + TypeScript) | Existing repo standard |

## Summary

Tech stack is inherited unchanged. U1 adds no new dependency, framework, database or infrastructure tool.