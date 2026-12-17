# Logical Components — U1 Foundation

Derived from `nfr-requirements/tech-stack-decisions.md` and `functional-design/functional-spec.md`.

The building blocks that carry the NFR designs. Each is a module inside the single deployable, not a service.

| Component | Responsibility | Key interfaces |
|---|---|---|
| `db` | The only place SQL is written; owns the pool, statement timeouts and transactions | `query`, `transaction(fn)` |
| `tenancy` | The guard that injects `projectId` into every query and refuses a missing scope | `scope(projectId)` returns a query builder that cannot drop the filter |
| `projectRepo` | Project, settings and lifecycle reads/writes; composes the C1 `Project` shape | `get`, `list`, `create`, `updateSettings`, `setLifecycle` |
| `sessionStore` | Issue, look up, slide, revoke sessions | `issue`, `verify`, `revoke` |
| `rateLimiter` | Fixed-window sign-in counter | `hit(address)`, `reset(address)` |
| `cryptoBox` | Envelope AES-256-GCM, key versions, `SecretValue` wrapper | `encrypt`, `decrypt`, `rotate` |
| `secretStore` | Reads and writes `Secret` rows through `cryptoBox` | `get`, `put`, `delete` |
| `auditWriter` | Inserts one immutable `ActivityEntry` per mutation | `append(entry)` |
| `unitOfWork` | Wraps a mutation and its audit append in one transaction | `run(fn)` |
| `snapshotService` | Streamed export with checksum; transactional import | `export`, `import`, `verify` |
| `clock` | One source of time, injectable for tests | `now()` |
| `errors` | The typed error taxonomy and its HTTP mapping | classes + `toResponse` |

## Rules these components share

- `db` is imported only by repositories and `unitOfWork`; a route never touches SQL.
- `tenancy` is the only way to build a project-scoped query; the lint rule rejects raw builders.
- `cryptoBox` is the only code that sees a plaintext secret; it hands back a `SecretValue` that refuses to serialise.
- `auditWriter` only inserts; no update or delete exists in the module.
- `unitOfWork` is required for any mutation that writes more than one row.
- `clock` is injected everywhere a timestamp is written, so expiry and window tests are deterministic.

## Dependency direction

`routes → repositories → tenancy → db`, and `repositories → cryptoBox/auditWriter/clock`. No component imports `routes`. `snapshotService` depends on `projectRepo` and `cryptoBox` only, which is why it can restore without a running app.
