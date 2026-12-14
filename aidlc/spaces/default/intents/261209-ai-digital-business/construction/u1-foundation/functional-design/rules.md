# Business Rules — U1 Foundation

```yaml
rules:
  - id: BR1.1
    statement: Every project-scoped read or write requires a projectId.
    category: validation
    applies_to: ProjectRepo, SecretStore, InstagramConnection, ActivityEntry
    trigger: any call that touches project data
    logic: IF projectId is absent, empty or unknown THEN refuse with MISSING_PROJECT_SCOPE or NotFound
    violation: the call fails; no fallback to another project and no ambient current project
    source: FR1.2

  - id: BR1.2
    statement: Only an authenticated owner session may act.
    category: authorization
    applies_to: every command and query reachable from the console or an API route
    trigger: each request
    logic: IF the session is missing, expired or revoked THEN refuse with UNAUTHENTICATED before any read or write
    violation: 401; nothing is read, written or logged beyond the refusal
    source: FR11.1

  - id: BR1.3
    statement: A project is created with a valid name, niche, business model and autonomy mode.
    category: validation
    applies_to: Project
    trigger: create or update
    logic: IF name or niche is blank after trim, or businessModel is outside the enum, or autonomyMode is outside Advisory/Assisted/Autonomous THEN refuse and name the field
    violation: creation is refused; no partial project row is written
    source: FR1.1

  - id: BR1.4
    statement: Lifecycle moves follow a closed set of transitions.
    category: policy
    applies_to: LifecycleState
    trigger: any lifecycle change
    logic: IF the move is not one of the allowed transitions THEN refuse with ILLEGAL_TRANSITION; a move to Error requires a reason
    violation: the state is unchanged and the refusal is audited
    source: FR1.3

  - id: BR1.5
    statement: Pausing preserves every record and the Instagram connection.
    category: constraint
    applies_to: LifecycleState, Project
    trigger: pause
    logic: IF the new state is Paused THEN keep all rows and the connection; only scheduling and autonomous runs stop
    violation: a pause that would delete or disconnect is refused
    source: FR1.3

  - id: BR1.6
    statement: A business-model change is additive and never rewrites history.
    category: policy
    applies_to: Project, ActivityEntry
    trigger: settings update of businessModel
    logic: IF a new model is set THEN record the previous value in the audit entry and apply the new one going forward
    violation: the update is refused; no business-model change happens silently
    source: FR1.4

  - id: BR1.7
    statement: Credentials are encrypted at rest and decrypted only for a call.
    category: constraint
    applies_to: Secret
    trigger: write or read of a secret
    logic: IF a secret is stored THEN persist ciphertext with a key version; on read decrypt in memory for that call only; IF no secret exists for (projectId, kind) THEN refuse with SecretMissing naming the kind and the Settings row that fixes it, never an empty string
    violation: the secret is refused rather than stored in plaintext; a missing secret never degrades to an empty value
    source: FR11.2

  - id: BR1.8
    statement: No secret can leave the process boundary.
    category: constraint
    applies_to: Secret, ActivityEntry, every log, error and response
    trigger: any serialisation or log of a record, error or response
    logic: IF a value has been decrypted THEN it lives only inside the calling function; secret-bearing records serialise through an allowlist of safe fields, and a leak test asserts that no log, error, response or audit field carries a secret
    violation: the operation fails safe and the leak test blocks the merge
    source: FR11.2

  - id: BR1.9
    statement: One Instagram account belongs to exactly one project.
    category: constraint
    applies_to: InstagramConnection
    trigger: connect or reconnect
    logic: IF providerAccountId is already bound to a different project THEN refuse with ACCOUNT_ALREADY_BOUND
    violation: no second binding is written
    source: FR6.1

  - id: BR1.10
    statement: A connection that is not Connected blocks publishing and shows the owner what to do.
    category: policy
    applies_to: InstagramConnection
    trigger: connection check, token revocation, reconnect
    logic: IF state is Disconnected, Revoked or Error THEN publishing is blocked and the console shows a reconnect banner naming the project
    violation: a publish attempt is refused before any provider call
    source: FR6.5

  - id: BR1.11
    statement: Every mutation appends exactly one audit entry, and entries are never changed.
    category: policy
    applies_to: ActivityEntry
    trigger: any state change in U1
    logic: IF a mutation commits THEN append one entry with actor, action, subject and time in the same transaction; never update or delete an entry
    violation: the mutation rolls back rather than committing unaudited
    source: NFR1

  - id: BR1.12
    statement: A project store round trip restores every record.
    category: policy
    applies_to: the whole unit
    trigger: export or import of a snapshot
    logic: IF a snapshot is imported THEN every record present at export exists afterwards with the same identity
    violation: the import fails and the store is left untouched
    source: FR12.2

  - id: BR1.13
    statement: A restore is owner-initiated and audited.
    category: authorization
    applies_to: restore
    trigger: import of a snapshot into a live store
    logic: IF the caller is not the owner THEN refuse; on success append an entry naming the snapshot
    violation: the restore does not run
    source: FR12.2

  - id: BR1.14
    statement: The project list is the owner's projects and nothing else.
    category: authorization
    applies_to: ProjectRepo.list
    trigger: listing projects
    logic: IF the session belongs to the owner THEN return only that owner's projects
    violation: no other owner's project is ever returned
    source: NFR1
```

## Summary

| Rule | Category | Source | In one line |
|---|---|---|---|
| BR1.1 | validation | FR1.2 | No project scope, no access |
| BR1.2 | authorization | FR11.1 | Signed-in owner or nothing |
| BR1.3 | validation | FR1.1 | A project needs valid fields |
| BR1.4 | policy | FR1.3 | Lifecycle moves are a closed set |
| BR1.5 | constraint | FR1.3 | Pause keeps everything |
| BR1.6 | policy | FR1.4 | Model changes keep history |
| BR1.7 | constraint | FR11.2 | Secrets encrypted at rest |
| BR1.8 | constraint | FR11.2 | Secrets never leak |
| BR1.9 | constraint | FR6.1 | One account, one project |
| BR1.10 | policy | FR6.5 | Not connected means no publishing |
| BR1.11 | policy | NFR1 | Every change is audited |
| BR1.12 | policy | FR12.2 | A snapshot restores everything |
| BR1.13 | authorization | FR12.2 | Only the owner restores |
| BR1.14 | authorization | NFR1 | You see only your projects |
