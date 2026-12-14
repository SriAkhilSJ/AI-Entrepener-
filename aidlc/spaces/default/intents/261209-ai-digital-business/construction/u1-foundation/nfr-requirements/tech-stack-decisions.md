# Tech Stack Decisions — U1 Foundation

| ID | Decision | Alternatives considered | Why this one |
|---|---|---|---|
| NFR6.1 | TypeScript on Next.js (App Router) for the app and its API routes | Separate Node service; Python service | Already the project's stack; one deployable on free hosting; the console and the API share types |
| NFR6.2 | PostgreSQL on Supabase Free, accessed through Drizzle ORM | SQLite; a hosted Postgres with a paid tier | Free, relational, and the migration path is explicit; the ₹500 ceiling rules out paid tiers |
| NFR6.3 | argon2id via a maintained `argon2` binding | bcrypt; scrypt | The frozen FR11.1 names argon2id |
| NFR6.4 | AES-256-GCM with a versioned key held in the environment | libsodium sealed boxes; KMS | No paid KMS; the versioned key supports rotation (NFR2.8) |
| NFR6.5 | Zod for boundary validation | io-ts; hand-written guards | Small, typed, and reads clearly for a non-technical owner |
| NFR6.6 | Vitest for unit/integration, Playwright for the screens | Jest; Cypress | Already in `package.json`; `npm run ci` runs them |
| NFR6.7 | Session cookie with a server-side session row | JWT-only sessions | Immediate revocation (NFR4.6) needs server state |

Constraints from the team's affirmed practices: no paid service, no recurring fee, one owner account, free hosting. Every decision above is reversible behind a module boundary except the database choice, which is the one to revisit if the free tier is outgrown.
