# Unit ↔ Story Map

One row per upstream story. Units are named by ID and construction directory.

| Story | Units | Where it is built |
|---|---|---|
| US1.1 | U1; U3; U8 | u1-foundation; u3-brain; u8-console |
| US2.1 | U2; U8 | u2-runtime; u8-console |
| US3.1 | U4; U8 | u4-content; u8-console |
| US4.1 | U3; U8 | u3-brain; u8-console |
| US5.1 | U2 | u2-runtime |
| US6.1 | U2; U3 | u2-runtime; u3-brain |
| US7.1 | U2; U4 | u2-runtime; u4-content |
| US8.1 | U1; U4; U5 | u1-foundation; u4-content; u5-instagram |
| US9.1 | U5; U6 | u5-instagram; u6-commerce |
| US10.1 | U2; U6; U8 | u2-runtime; u6-commerce; u8-console |
| US11.1 | U2; U8 | u2-runtime; u8-console |
| US12.1 | U7 | u7-learning |
| US13.1 | U7; U8 | u7-learning; u8-console |
| US14.1 | U1; U6 | u1-foundation; u6-commerce |
| US15.1 | U2; U8 | u2-runtime; u8-console |
| US16.1 | U1; U9 | u1-foundation; u9-operations |
| US17.1 | U1 | u1-foundation |
| US18.1 | U1 | u1-foundation |
| US19.1 | U8; U9 | u8-console; u9-operations |

## Implementation order within each unit

1. **U1 Foundation** — schema and tenancy, then auth, project lifecycle, secrets, audit; backup/restore first so everything after is recoverable.
2. **U2 Runtime** — job runner, ProviderHub selection, Ledger reservations, MediaStore, `MetricsPort` declaration.
3. **U3 Brain** — research, then strategy, then Brain answers against the port's test double.
4. **U4 Content** — production and the local renderer, then ReviewDesk's versioned approval.
5. **U5 Instagram** — connection, publish, insights (writing `InsightSnapshot`), comments, DM.
6. **U6 Commerce** — affiliate, listing, checkout, delivery, refunds, deals, privacy.
7. **U7 Learning** — `MetricsPort` implementation, weekly analysis, experiment, plan change.
8. **U8 Console** — screens in walk order: Create a project, Portfolio, Project, Approvals, Content studio, Brain, Settings.
9. **U9 Operations** — backup drill, CI, deploy, health.

## Cross-cutting rows

- **Walking skeleton:** US1.1, US2.1, US3.1, US6.1, US7.1 and US8.1 — the units U1, U2, U3, U4, U5 and U8. U6, U7 and U9 are outside it, and so is US16.1. For that slice U8 renders only its U1–U5-backed screens; the Learning screens are added when U7 lands and the Sales panel when U6 lands.
- AT32 (project isolation) is proven in U1 and re-checked by every unit's tests against its own queries, jobs and MediaStore keys.
- Every screen, control and command in the refined mockups belongs to a unit: Portfolio, Settings, Create a project, Approvals, Content studio and **Brain** to U8 (with U1, U4 and U3 behind them), Project and Sales panel to U8 with U6. U8 owns the screen in every case; a service unit never builds one.
- US19.1 (usability and reliability) spans U8's screens and U9's CI.

Every acceptance criterion is built in the units named on its story's row; no story is Deferred.
