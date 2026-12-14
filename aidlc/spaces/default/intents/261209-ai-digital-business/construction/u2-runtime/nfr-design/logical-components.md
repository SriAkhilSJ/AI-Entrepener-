# Logical Components — U2 Runtime

Derived from `nfr-requirements/tech-stack-decisions.md` and `functional-design/functional-spec.md`.

| Component | Responsibility | Interfaces |
|---|---|---|
| `ledger` | The only writer of `cap_state`; reserve, settle, release, expiry, over-cap consumption | `reserve`, `settle`, `release`, `readCaps`, `resolveException`, `setCap` |
| `providerHub` | Selects a provider, sets the hard limit, reserves, dispatches, settles | `complete`, `generate`, `search`, `render` |
| `selection` | Walks `ProviderConfig`, reads `QualityEvaluation`, applies the equal-or-higher rule | `choose(projectId, capability, ceiling)` |
| `jobRunner` | Claim, lease, run, retry, close | `claim`, `succeed`, `fail`, `timeout` |
| `reconciler` | Sweeps dispatched and recently released operations; settles or opens an exception | `run(limit)` |
| `mediaStore` | Project-scoped put/get/delete and signed delivery links | `put`, `get`, `delete`, `deliveryLink` |
| `providerClients` | One typed client per provider behind the interface, with the host allowlist and the timeout | `call(...)` |

## Rules these components share

- `ledger` is the only module that writes `cap_state`. A query elsewhere that changes a cap total is a defect.
- `providerHub` is the only caller of `ledger.reserve` and the only place a provider client is invoked.
- `reconciler` is the only caller of `settle`/`release` for an operation the hub did not finish.
- `mediaStore` derives the storage key from its own row, never from the caller's string.
- `selection` reads scores; it never writes them (measurement lives with the evaluation job).

## Dependency direction

`providerHub → selection, ledger, providerClients`; `jobRunner → providerHub`; `reconciler → ledger, providerClients`. Nothing imports `providerHub` except the job runner and the routes that enqueue.
