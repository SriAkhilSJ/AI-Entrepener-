# Evidence

## Participants

- Lead: `aidlc-pipeline-deploy-agent` (worked alone; the collaborators switch is off for this scope, so no support contributions were produced).

## Sources inspected

- Reverse-engineering knowledge base: `aidlc/spaces/default/codekb/AI-Digital-Marketing-Money-Machine/` (`business-overview.md`, `architecture.md`, `code-structure.md`, `technology-stack.md`, `dependencies.md`, `code-quality-assessment.md`).
- Repository evidence: `package.json` (single Next.js app, `npm run ci`), `next.config.mjs`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `.github/workflows/`.
- Existing affirmed practices: `aidlc/spaces/default/memory/team.md` and `aidlc/spaces/default/memory/project.md`.
- Owner interview answers in `practices-discovery-questions.md`.

## What the evidence showed

- The repository is one deployable, one package, one CI command. There is no branch-per-package or monorepo practice to discover.
- CI runs typecheck, lint, unit/integration tests, coverage, build and browser tests. Testing is established and enforced, so the affirmed "test-after for the important parts" matches how the code was actually built.
- Deployment targets free hosting; there is no staging environment and no paid infrastructure in the code or config.
- Code style is tool defaults: ESLint flat config extends Next's rules; no custom formatting rules.

## Interview decisions (confirmed)

1. **Way of working:** a branch per change, merged into `main` when it works.
2. **First build:** one thin end-to-end slice that runs the whole way through, then features added on top.
3. **Testing posture:** tests written after the code, for the important parts.
4. **Where it runs:** free hosting — Vercel or Render free tier. No paid hosting.
5. **Code style:** no preference; tool defaults are fine.

## Owner inputs recorded, not promoted

- The owner has a **Canva Pro** plan and wants it used for the content studio (designs, carousels, video via MP4 export). Implementation will call the Canva Connect API at runtime; the MCP is for assistant-side work.
- The owner wants **open-source DuckDuckGo search** (via an MIT-licensed client) as the free research provider. DuckDuckGo itself is not open source; the client is.
- The owner will supply a **video generation API** later. This may change the no-paid-services constraint; the existing rule stands until the owner changes it.

## Team change (confirmed this run)

- **Two people build this project.** The product keeps **one owner account**; the second person is a builder/reviewer, not an app user.
- A branch per change, with a **pull-request review** before merging to `main`.
- This was kept for the team and is recorded in `aidlc/spaces/default/memory/team.md` under Way of Working.

## New code location

- The owner created `https://github.com/SriAkhilSJ/AI-Entrepener-.git` and it is cloned at `C:\Users\Administrator\AI-Entrepener-` (currently a `README.md` only).
- This intent is bound to the current workspace, so it cannot register a sibling repo. The new repo is the future code location for the new platform; this workflow stays on the old app as the audit and reference.

## Unresolved uncertainty

- Whether the owner's "one user until v1 earns" rule permits multiple projects for the same single owner (this decides whether tenancy starts now).
- Canva Connect API billing and rate limits for runtime exports, versus the Pro plan.
- Which video generation API the owner will provide, and whether it introduces a recurring fee.
