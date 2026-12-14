# Unit Dependency DAG

```yaml
units:
  - name: u1-foundation
    kind: service
    depends_on: []
  - name: u2-runtime
    kind: service
    depends_on: [u1-foundation]
  - name: u3-brain
    kind: service
    depends_on: [u1-foundation, u2-runtime]
  - name: u4-content
    kind: service
    depends_on: [u1-foundation, u2-runtime, u3-brain]
  - name: u5-instagram
    kind: service
    depends_on: [u1-foundation, u2-runtime, u4-content]
  - name: u6-commerce
    kind: service
    depends_on: [u1-foundation, u2-runtime, u4-content]
  - name: u7-learning
    kind: service
    depends_on: [u1-foundation, u2-runtime, u3-brain, u4-content, u5-instagram, u6-commerce]
  - name: u8-console
    kind: ui
    depends_on: [u1-foundation, u2-runtime, u3-brain, u4-content, u5-instagram, u6-commerce, u7-learning]
  - name: u9-operations
    kind: packaging
    depends_on: [u1-foundation, u8-console]
```

```mermaid
flowchart LR
  U1[u1-foundation] --> U2[u2-runtime]
  U1 --> U3[u3-brain]
  U2 --> U3
  U1 --> U4[u4-content]
  U2 --> U4
  U3 --> U4
  U1 --> U5[u5-instagram]
  U2 --> U5
  U4 --> U5
  U1 --> U6[u6-commerce]
  U2 --> U6
  U4 --> U6
  U1 --> U7[u7-learning]
  U2 --> U7
  U3 --> U7
  U4 --> U7
  U5 --> U7
  U6 --> U7
  U1 --> U8[u8-console]
  U2 --> U8
  U3 --> U8
  U4 --> U8
  U5 --> U8
  U6 --> U8
  U7 --> U8
  U1 --> U9[u9-operations]
  U8 --> U9
```

| Unit | Depends on | Why |
|---|---|---|
| U1 Foundation | — | Tenancy, auth, audit, secrets |
| U2 Runtime | U1 | Runs, providers, money gate and media need projects |
| U3 Brain | U1, U2 | Research and strategy need project context and the provider path |
| U4 Content | U1, U2, U3 | Content needs the strategy, the provider and media |
| U5 Instagram | U1, U2, U4 | Publishing needs an approved item and stored media |
| U6 Commerce | U1, U2, U4 | Money needs an approved listing and the ledger |
| U7 Learning | U1, U2, U3, U4, U5, U6 | The projection reads published insights, confirmed sales and the decision record; a plan change needs the approval item |
| U8 Console | U1–U7 | The UI composes every unit |
| U9 Operations | U1, U8 | Backup, CI and deploy wrap the finished system |

## Integration points

- **U1 → everywhere:** typed project-scoped repository; no unit reads another's table directly.
- **U2 → U3/U4/U5/U6/7:** `ProviderHub.complete/generate`, `Ledger.reserve/settle`, `MediaStore.put/get`.
- **`MetricsPort` (declared in U2, implemented in U7):** `recordFact(projectId, kind, payload)` — called by U5 (insights) and U6 (clicks, sales, money) and consumed by U7's projection; `readMetrics(projectId, range)` — called by U3 and U8. U7 never reads `InsightSnapshot`, `Publication`, `Sale` or `Ledger` directly. U3 depends on the port, not on U7, which is what keeps the graph acyclic. Until U7 is present, the port's test double returns "not measured yet" and the console renders that as an empty state.
- **U3 → U4:** `Strategy` and the creative brief. **U3 → its own record:** the proposed change lives in `DecisionRecord`; U7 reads it and creates the `PlanChange`.
- **U4 → U5/U6:** the approved `ContentItem` and its content hash; a stale hash is refused.
- **U5/U6 → U7:** insights and sales through `MetricsPort`; U7 never reads `Publication`, `Sale` or `Ledger`.
- **U7 → U4:** a `PlanChange` (offer, format or angle; or a niche change needing owner approval) becomes a `ReviewItem`.
- **Everyone → U1:** `Chronicle.append` for every state change.

## Parallel opportunities

- After U4: U5 and U6 have no edge between them and can be built at the same time, each in its own copy of the project with only U1, U2 and U4 present.
- U7 needs both U5 and U6, so it starts once they land; it does run in parallel with U8's skeleton screens (Create a project, Portfolio, Project without the Sales panel, Approvals, Content studio, Brain), which need U1–U5 only.
- U9's CI and backup work can begin as soon as U1 and U8 exist.

No cycles. Every edge is a build-or-test necessity, and no unit consumes data from a unit that depends on it.
