# Unit Test Instructions — u1-foundation

Test-after, in the order the Testing Contract sets: build a layer, then write and run its tests before moving on. The tenancy guard and the audit writer carry the invariants, so they get a test per method and per boundary rather than a sample.

## Stack

| Tool | For |
|---|---|
| Vitest | unit and integration against a real test database |
| `src/db/seed-u1.ts` | deterministic fixtures (one owner, three projects, one connection); never a shared mutable database |

No browser tests in this unit: U1 ships no screen. Playwright stays configured for U8.

## How to run this unit's tests

Run these from the workspace root exactly as written. They are scoped to this unit's files on purpose: Build and Test runs every unit's commands, so a bare `npm test` would rerun the whole suite once per unit.

```
npx vitest run tests/db tests/tenancy tests/project tests/session tests/secret tests/audit tests/recovery tests/ops tests/api
```

The first run must fail loudly on an empty suite before any test is written — that is the plan's Step 2 check.

## What must be tested

- **Schema** (`tests/db`): the seven tables exist; the unique keys hold; an audit update or delete is refused.
- **Tenancy** (`tests/tenancy`): every repository method returns nothing across a project boundary (AT32); a missing `projectId` throws `MissingProjectScope`.
- **Project** (`tests/project`): the composed C1 shape; create defaults; settings upsert; every lifecycle move, refused or allowed.
- **Session** (`tests/session`): expiry, revocation, five-attempts-a-minute rate limit.
- **Secret** (`tests/secret`): round trip; rotation; `SecretMissing` names the kind; **the leak test** — a `SecretValue` cannot be JSON-serialised, interpolated or logged.
- **Audit** (`tests/audit`): one entry per mutation; a failed audit append rolls the mutation back.
- **Recovery** (`tests/recovery`): export/import round trip preserves identity; a corrupted checksum applies nothing.
- **Routes** (`tests/api`): no session refused before any read; another project's id is `NotFound`; no secret in any response.
- **Ops** (`tests/ops`): status prints projects and audit, prints no secret, refuses without a database.

## Coverage

The 80% line floor is measured on the full suite by `npm run ci`, not on this unit's subset. Do not lower a threshold to make a step pass.
