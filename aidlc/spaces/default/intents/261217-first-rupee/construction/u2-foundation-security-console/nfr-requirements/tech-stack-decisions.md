# NFR Requirements — Tech Stack Decisions (u2-foundation-security-console)

## Sources

- [functional-spec] `construction/u2-foundation-security-console/functional-design/functional-spec.md`
- [requirements] `inception/requirements-analysis/requirements.md`
- [technology-stack] `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/technology-stack.md`

## Tech stack decisions

U2 inherits the project's existing tech stack. No new technology selections.

| Category | Choice | Rationale |
|---|---|---|
| Language | TypeScript (strict mode) | Existing project standard; no change |
| Framework | Next.js 15 (App Router) | Existing project standard; no change |
| Database | PostgreSQL (prod) / PGlite (tests) via Drizzle | Existing project standard; no change |
| Auth | Owner session store (HMAC cookie) + argon2id password hashing | Existing u1 foundation; no change |
| Secret storage | AES-256-GCM encrypted SecretRecord | Existing u1 foundation; no change |
| Testing | Vitest 3.x + PGlite + Playwright E2E | Existing project standard; no change |
| Linting | ESLint 9 flat config (Next core-web-vitals + TypeScript) | Existing project standard; no change |

## Summary

No new technology selections or changes for U2. All tech stack decisions inherited from the project's existing configuration.