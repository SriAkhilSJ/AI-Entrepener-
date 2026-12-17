# Code Summary — u1-foundation

Stage: `code-generation`. Date: 2026-12-14.
Testing Contract: `sha256:419b2b9517eb0590962e075ba7f5ff5dc70de099f4c34f5615d4724d84efb709`
(test-after; implement each layer, then write and run its tests; mvp scope floor of
80% line coverage on the full suite).

**This file replaces a summary of the retired five-unit build.** That build's code
(`src/foundation/{queue,rules,clock,voice,mind,shop,face}`, `src/ui/*`, the screens)
is still in the tree and was deliberately not edited or deleted; what follows
describes the nine-unit design's **u1-foundation**, which is tenancy only. The
earlier record is superseded, not lost: the audit log and the review files beside
this one still hold it.

## What was built

The tenancy root of the new design: an owner signs in, creates projects, changes a
project's settings and lifecycle, stores project credentials encrypted, reads an
immutable audit, and can export and restore the whole store. Nothing public, nothing
billable, no screen.

| Layer | Files |
|---|---|
| Configuration | `src/foundation/db/{env,client,indexes}.ts`, `.env.example`, `eslint.config.mjs` |
| Data model | `src/foundation/db/schema.ts`, `drizzle/0001_u1_foundation.sql`, `src/db/seed-u1.ts` |
| Tenancy | `src/foundation/db/tenancy.ts` |
| Repositories | `src/foundation/project/repo.ts`, `session/store.ts`, `audit/{writer,page,unit-of-work}.ts` |
| Business logic | `project/lifecycle.ts`, `auth/owner-session.ts`, `secret/{crypto-box,store}.ts`, `connection/store.ts`, `recovery/snapshot.ts` |
| API | `src/app/api/projects/**` (list, create, lifecycle, settings, secrets, audit), `src/app/api/auth/route.ts` (extended), `src/app/api/projects/shared.ts`, `src/middleware.ts` (extended) |
| Operator | `scripts/ops.mjs`, `scripts/ops.d.mts`, `package.json`'s `ops` script |
| Tests | `tests/{db,tenancy,project,session,secret,audit,recovery,ops,api}/…`, `tests/fixtures/u1.ts` |

## Files created, by plan step

- **Step 1** — `db/env.ts` (zod check for `DATABASE_URL`, `SESSION_SECRET`, `DATA_KEY_V1`, `APP_ORIGIN`; one refusal naming every bad variable), `db/client.ts` (reuses the one pool, adds `STATEMENT_TIMEOUT_MS` and `transaction()`), `db/indexes.ts`, three codes added to `src/shared/errors.ts`, `.env.example`.
- **Step 2** — `src/db/seed-u1.ts` (one owner, three projects, one audit entry each, one connection; refuses under `NODE_ENV=production`). `vitest.config.ts` and `tests/setup.ts` reused; `tests/setup.ts` gained `DATA_KEY_V1` for the secret tests. `unit-test-instructions.md` was already the current plan's file and was read, not rewritten.
- **Step 3/4** — `db/schema.ts` (seven records, six enums, the unique keys, the lifecycle and audit checks), `drizzle/0001_u1_foundation.sql` (additive; the audit's write-once trigger), `tests/db/{u1-schema,env}.test.ts`.
- **Step 5/6** — `db/tenancy.ts`, `project/repo.ts`, `session/store.ts`, `audit/{writer,unit-of-work}.ts`; `tests/{tenancy/isolation,project/repo,audit/writer}.test.ts`.
- **Step 7** — `project/lifecycle.ts` (§W4 as data; `IllegalTransition`), `auth/owner-session.ts` (the u1 owner boundary), `secret/crypto-box.ts` (AES-256-GCM, versioned key, leaking-proof `SecretValue`), `secret/store.ts`, `connection/store.ts`, `recovery/snapshot.ts`, `audit/page.ts` (the keyset reader the audit route needs). `project/repo.ts` now calls the transition table and audits a refusal; `create` starts at `Initializing` (§W2).
- **Step 8** — `tests/project/lifecycle.test.ts`, `tests/session/session.test.ts`, `tests/secret/{crypto,store}.test.ts`, `tests/recovery/snapshot.test.ts`.
- **Step 9** — `src/app/api/projects/{route.ts,shared.ts}`, `[id]/{lifecycle,settings,secrets,audit}/route.ts`; `src/app/api/auth/route.ts` gained the owner-session mirror; `src/middleware.ts` gained the owner-API seal check.
- **Step 10** — `tests/api/u1-routes.test.ts`.
- **Step 11** — `scripts/ops.mjs` + `npm run ops` (`node scripts/ops.mjs`), `scripts/ops.d.mts`.
- **Step 12** — `tests/ops/status.test.ts`.
- **Step 13** — `.env.example` carries every variable the app reads; `DATA_KEY_VERSION` added. `npm run ci` untouched.
- **Step 14** — this file, `traceability.json`.

## Commands run and their results

| Command | Result |
|---|---|
| `npm run typecheck` | clean (`tsc --noEmit`, strict, `noUncheckedIndexedAccess`). |
| `npm run lint` | 0 errors, 0 warnings. |
| `npx vitest run tests/db tests/tenancy tests/project tests/session tests/secret tests/audit tests/recovery tests/ops tests/api` | **262 passed, 2 failed** — both failures are `tests/api/download.test.ts` (u4-shop), pre-existing and unrelated: see "Still open" below. Every u1 file passes. |
| `npx vitest run tests/db tests/tenancy tests/project tests/session tests/secret tests/audit tests/recovery tests/ops` | 140 passed / 12 files — the same suite without another unit's files. |
| `npx vitest run tests/this-unit-has-no-tests-yet` | exits **1**, `No test files found, exiting with code 1` — an empty suite cannot be mistaken for a green one. |
| `npm run ops -- status` | see `tests/ops/status.test.ts`; the script is driven there through its own database seam against the in-process Postgres. |

### Test counts

| Area | File | Tests |
|---|---|---|
| Schema | `tests/db/u1-schema.test.ts` | 13 |
| Environment check | `tests/db/env.test.ts` | 4 |
| Tenancy (AT32) | `tests/tenancy/isolation.test.ts` | 11 |
| Project repository | `tests/project/repo.test.ts` | 18 |
| Lifecycle | `tests/project/lifecycle.test.ts` | 11 |
| Sessions and rate limit | `tests/session/session.test.ts` | 16 |
| Crypto box (incl. leak test) | `tests/secret/crypto.test.ts` | 16 |
| Secret store | `tests/secret/store.test.ts` | 12 |
| Audit writer | `tests/audit/writer.test.ts` | 9 |
| Recovery | `tests/recovery/snapshot.test.ts` | 11 |
| Routes | `tests/api/u1-routes.test.ts` | 19 |
| Ops | `tests/ops/status.test.ts` | 8 |
| **u1 total** | | **148** |

(The plan estimated about 55. The contract's `standard` strategy — five to eight per
component plus integration at every boundary — and the unit instructions' "a test per
method and per boundary" for the tenancy guard and the audit writer took it past
that. More volume, not different work.)

## Key implementation decisions

1. **The lifecycle table is data, and the repository cannot go around it.**
   `lifecycle.ts` holds §W4 as a `Record<State, State[]>`, and
   `tests/project/lifecycle.test.ts` walks all 64 state pairs against a hand-written
   copy of the spec. `setLifecycle` reads the current state inside its transaction, so
   two moves cannot both believe they are allowed.
2. **A refusal is audited without being rolled back.** The transition check runs
   inside the transaction; a refusal leaves it with the state untouched and returns a
   marker, and the refusal entry is appended afterwards in its own statement. A throw
   inside the transaction would have taken the entry with it — the opposite of §W4 §3.
3. **Write-once is a trigger, not a convention.** `audit_entry` refuses UPDATE and
   DELETE with `RAISE EXCEPTION … 'write-once'`, so even a future module gets a
   refusal at the row. The suite asserts both, and the fixtures' cleanup has to be a
   `TRUNCATE` because a delete is refused — which is itself evidence.
4. **The tenancy guard is a value, not a filter.** `scope(projectId)` is the only
   producer of a `ProjectId` and of the `where()` predicate; a repository method with
   no id has nothing to pass and no filter to forget (BR1.1, AT32).
5. **The audit page is owner-scoped in the same statement.** Its first version filtered
   by project only, and `tests/api/u1-routes.test.ts` caught another owner's project
   returning its own entries. It now joins `project` on `owner_id`, so a foreign id is
   an empty page with no second query to forget (BR1.14).
6. **`SecretValue` makes leaking an error.** `toJSON`, `toString` and
   `Symbol.toPrimitive` all throw; `reveal()` is the one door. The leak test drives
   `JSON.stringify`, template interpolation, `String()`, spread, `Object.entries` and a
   real log line through the app's own logger factory.
7. **The key version is authenticated, not just stored.** It is passed as GCM
   additional data, so a row whose `key_version` was edited fails to open instead of
   decrypting to nonsense. Rotation is "add `DATA_KEY_V2`, restart": old rows keep
   their version and still open.
8. **The snapshot's checksum is checked before the transaction opens**, and the whole
   restore is one transaction, so a corrupt or half-applicable file leaves the store
   exactly as it was (BR1.12). Secrets travel as ciphertext plus key version (BR1.8).
9. **The ops script is a seam, not a hard-coded connection.** `runStatus` takes a
   `query` factory, so the suite drives the real renderer and the real SQL against the
   in-process Postgres, and the CLI opens `pg` only when nothing was injected.

## Deviations

1. **`owner_session` and `audit_entry`, not `session` and `activity_entry`.** The
   retired build already owns tables with those names and a different shape; a table
   name is global in Postgres. Overloading them would have forced the new subject
   columns to be nullable, which is the hole BR1.11 closes. Recorded in
   `schema.ts`'s module comment.
2. **`create` starts a project at `Initializing`, not `Not Started`.** §W2 step 3 says
   so explicitly. `Not Started` stays as the column default and as the `from` state of
   the first allowed move. Three earlier tests changed with it.
3. **`auth/owner-session.ts` is a new sibling, not an edit to `auth/session.ts` or
   `auth/guard.ts`.** Those two serve the AccessGate that shipped before this unit (a
   row with no owner, no `revokedAt`); rewriting them would change that build's
   behaviour for no gain here. The new module imports the existing HMAC seal, cookie
   name and attributes and adds only what BR1.2 needs against u1's own record.
4. **Sign-in writes two session rows under one cookie.** The route creates the
   AccessGate's row (so the earlier build's pages keep working) and mirrors its id and
   expiry into `owner_session` with the owner's id. One cookie, one expiry, two
   readers. Sign-out deletes one and revokes the other.
5. **`audit/page.ts` is new.** The plan gave the writer to Step 5 and the audit route
   to Step 9; the route needs a reader, and putting a query in a handler would break
   the module boundary the rest of the unit keeps.
6. **`listSecrets` returns metadata only.** The plan says the secrets route "never
   returns a value"; a screen also has to know whether a credential exists. The
   metadata read is the smallest thing that answers that, and it is what the route's
   leak test asserts against.
7. **`connection/store.ts` also enforces §W5's state diagram.** The plan asked only for
   "one account per project"; a `Disconnected → Revoked` move is nonsense the module
   can refuse in three lines, so it does, with the same `ILLEGAL_TRANSITION` code.
8. **The snapshot is built in memory, not streamed.** At this scale (a portfolio of
   projects, not a queue of millions), a string is the honest implementation and the
   property the rule needs — the checksum is over exactly the bytes returned — holds.
   Real streaming is C15/U9's, which the spec says owns the restore API.
9. **`owner_session` is not in the snapshot.** Sessions are live credentials, not
   records of the business; restoring them would resurrect a revoked login. The owner
   signs in again after a restore.
10. **Two error codes added beyond the plan's four:** `ILLEGAL_TRANSITION` (BR1.4 names
    it) and `SECRET_UNREADABLE` (a stored value that will not open — the remedy is the
    same as a missing one, but the cause is not).
11. **`scripts/ops.d.mts`** exists so TypeScript can import the `.mjs` script in the
    test; the script itself stays plain JavaScript so it runs without a build.
12. **`eslint.config.mjs` gained a narrow override for `scripts/**/*.mjs`.**
    Pre-existing fix: `npm run lint` was failing on `scripts/quality-probe.mjs` (five
    `no-console` errors) before this unit started, and `ops.mjs` needs to print too. A
    command-line tool's job is to print; the app's own rule (the redacting logger is the
    only console) still covers everything under `src/`.
13. **`DATA_KEY_VERSION` added to `.env.example`.** It is read by the crypto box (which
    version new writes use) and was not in the plan's list.

## What no upstream artifact asked for

- `src/foundation/audit/page.ts` and `listSecrets` — reads the routes needed; the plan
  named the routes and the writer, not the readers.
- `connection/store.ts`'s transition table — asked for by §W5's diagram, not by a plan
  line.
- `scripts/ops.d.mts` — a typing artefact for a JavaScript file.

## Pre-existing, not this unit's

`tests/api/download.test.ts` has **two failing tests** in this tree, and they are not
caused by this work. Its fixtures are anchored to `NOW = 2026-12-10T09:00Z` and it
creates a delivery link expiring 72 hours later; the route under test calls
`streamDelivery(…, { now: new Date() })`, so on 2026-12-14 the link is simply expired:
one test expects 200 and gets 410, the other expects the "used five times" sentence
and gets the expiry sentence. The fix is one line in u4-shop's route or its test (pass
`NOW`, or anchor the fixture to the real clock). u4-shop is not this unit's file, so it
was left alone and is reported here instead.

## Repair — review findings

Three defects the reviewer found in this unit, each closed in the code and pinned by a
test. Nothing else changed.

### R-1 (Major) — secrets had no owner boundary

The secrets route passed only the project id into the store, so any signed-in caller
could read metadata for, write into, or delete a credential on another owner's project.

**Fix.** The boundary moved into the store, where it cannot be forgotten: every entry
point (`listSecrets`, `getSecret`, `putSecret`, `removeSecret`) now takes
`{ ownerId, projectId }` and its first act is `requireOwnedProject` — the same check
`ProjectRepo.get` makes, exported from `project/repo.ts` so there is one implementation
rather than one per module. Another owner's project is `ProjectNotFound` (404) before
any read, write or delete; a malformed id is still `MISSING_PROJECT_SCOPE`.

**Tests.** `tests/api/u1-routes.test.ts > the secrets route holds the owner boundary
(BR1.2, AT32)` — two owners: the intruder's GET, PUT and DELETE all answer 404, the
store is byte-for-byte unchanged (the ciphertext compared before and after), the real
owner's value still reads back, and a second case proves the route still answers the
real owner so the fix did not simply close it. `tests/secret/store.test.ts > the owner
boundary (BR1.2, AT32)` proves the same at the store, including that a missing owner is
`INVALID_INPUT` and a missing project is `MISSING_PROJECT_SCOPE`.

### R-2 (Minor) — write-once missed TRUNCATE

The audit table refused UPDATE and DELETE but not `TRUNCATE`, which fires neither.

**Fix.** `drizzle/0001_u1_foundation.sql` now adds a statement-level
`BEFORE TRUNCATE` trigger (`audit_entry_no_truncate`) raising the same `write-once`
exception from the same function, and the `REVOKE` line covers `TRUNCATE` too. The test
fixture's `resetU1` disables both triggers around its one statement and re-enables them
immediately — the reset has to say out loud that it is the reset, and no application
path has a truncate at all.

**Test.** `tests/db/u1-schema.test.ts > refuses to erase the audit by truncating it
(BR1.11)` — `TRUNCATE audit_entry` and `TRUNCATE project CASCADE` both raise, and both
tables still hold their rows.

### R-3 (Minor) — false change records

`updateSettings` listed a field as changed whenever the patch carried it, so
`{ postingCadence: 'daily' }` on a project already on `daily` recorded a change that
never happened.

**Fix.** The settings row is read inside the transaction and each field is compared
before it is named. When nothing moved, the existing row is left untouched
(`onConflictDoNothing`, not an upsert with a new `updatedAt`) and the one entry says
`changed: []` — still exactly one entry per request, as BR1.11 requires.

**Test.** `tests/project/repo.test.ts > records only the fields whose value actually
moved (BR1.6)` — a no-op patch records `[]` and leaves the row as it was; a patch that
moves one of two fields records exactly that one.

### Commands after the repair

| Command | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors, 0 warnings |
| `npx vitest run tests/db tests/tenancy tests/project tests/session tests/secret tests/audit tests/recovery tests/ops tests/api` | **267 passed, 2 failed** — the same two pre-existing `tests/api/download.test.ts` failures described under "Pre-existing, not this unit's"; every u1 test passes |
| `npx vitest run tests/secret tests/db tests/project tests/tenancy` | 98 passed / 8 files |

### One follow-up this repair does not cover

`src/foundation/connection/store.ts` takes a bare `projectId` on the same terms the
secret store did. No route reaches it today (u2 owns the connect flow), so it is not a
hole yet; when that route lands it must pass the owner through, and
`requireOwnedProject` is now the one call to make. Reported rather than changed, to keep
this repair to the three findings.

## Still open

1. **The plan's Step 2 "fails loudly on an empty suite" check was done after the fact.**
   The first tests were written in the earlier bolt; the property was verified by
   running `npx vitest run tests/this-unit-has-no-tests-yet`, which exits 1 with
   "No test files found". Same conclusion as the retired build's summary reached, and
   for the same reason: the check cannot be run before the first test once the first
   test exists.
2. **No migration has been applied to a real Postgres here.** `0001_u1_foundation.sql`
   is applied to PGlite (the same engine family, the same SQL) on every test file;
   `npm run db:migrate` applies it to `DATABASE_URL` once it is set.
3. **`npm run ci` was not run end to end**: it would run `test:e2e`, which starts two
   dev servers on ports 3100/3101, and the two pre-existing `download.test.ts`
   failures above would stop the coverage step regardless. Typecheck, lint and the
   whole unit suite were run individually.
