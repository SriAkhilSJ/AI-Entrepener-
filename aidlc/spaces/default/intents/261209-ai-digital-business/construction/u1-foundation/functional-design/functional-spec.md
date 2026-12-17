# Functional Specification — U1 Foundation

This file is the source of truth for **workflows** and **state machines**. `entities.md` owns the data shape and `rules.md` owns the decision logic; the ER diagram and the rules table below are derived views.

Stories implemented here: **US1.1** (create a project), **US8.1** (connection state), **US14.1** (protect data — the credential half), **US16.1** (recover — the mechanism), **US17.1** (lifecycle), **US18.1** (account and integrations).

## Workflows

### W1 — Sign in

1. The owner submits the account email and password.
2. The system looks up the single owner account.
3. Verify the password against the argon2id hash.
4. On failure: increment the rate-limit counter for that account and IP, refuse with a generic message, and audit `auth.failed`.
5. On success: issue a session with an expiry, store it, audit `auth.signed_in`, and return the session.
6. Any later request presents the session; a missing, expired or revoked session is refused before any read (BR1.2).

### W2 — Create a project

1. The owner submits name, niche, business model and autonomy mode.
2. Validate the fields (BR1.3); a blank name or niche is refused naming the field.
3. Write the `Project` row, its `ProjectSettings` with defaults, and `LifecycleState = Initializing`.
4. Append one audit entry `project.created` in the same transaction (BR1.11).
5. Return the project; the console shows it in the portfolio.

### W3 — Read and switch a project

1. The console lists the owner's projects (BR1.14).
2. Selecting one changes the console's displayed project. The selection is a display value only — it is never stored in the session and never used as a default argument.
3. Every call passes `projectId` explicitly; there is no ambient project a job or a request could inherit (BR1.1).

### W4 — Lifecycle: pause, resume, error

1. The owner or a policy action requests a lifecycle move.
2. Validate the transition (BR1.4). The allowed moves, and only these:
   - `Not Started → Initializing`, `Initializing → Active`, `Initializing → Error`
   - `Active ⇄ Working`
   - `Active|Working → Waiting for Approval`, `Waiting for Approval → Waiting for Trigger`, `Waiting for Trigger → Active`
   - `Active|Working|Waiting for Approval|Waiting for Trigger → Paused`
   - `Paused → Active`
   - `Active|Working|Initializing|Paused → Error`
   - `Error → Paused` (owner acknowledges), `Error → Active` (owner retries) — `Error` is recoverable, never terminal
3. A move to `Error` requires a reason; refusals are audited.
4. `Paused` keeps every row and the Instagram connection (BR1.5); only scheduling and autonomous runs stop.
5. Append the audit entry with the previous state, the new state and the reason.

### W5 — Connect Instagram

1. The owner starts a connection; the system exchanges the code for a token.
2. Read the provider account id and username.
3. If that account is bound to another project, refuse with `ACCOUNT_ALREADY_BOUND` (BR1.9).
4. Store the token as a `Secret` of kind `instagram_token` (BR1.7) and write the `InstagramConnection` row with state `Connected`.
5. If the connection later fails a check, move the state to `Revoked` or `Error`; publishing is blocked and the console shows the reconnect banner (BR1.10).
6. Audit every state change.

### W6 — Store and read a secret

1. Write: encrypt with the current key version, store ciphertext, audit `secret.stored` with the kind only — never the value.
2. Read: decrypt in memory for the caller's single call; the plaintext is never returned to a client, logged, or written to an audit entry (BR1.8).
3. Delete: remove the ciphertext and audit `secret.deleted`.

### W7 — Read the audit

1. The owner opens the audit list for a project.
2. The system reads entries for that project, newest first, paginated.
3. Entries are immutable: no edit or delete path exists (BR1.11).

### W8 — Recovery mechanism

1. Export: serialise every U1 record to an encrypted snapshot with a checksum, and record the snapshot id.
2. Import: verify the checksum, then restore every record with its identity in one transaction (BR1.12).
3. A restore is owner-only and audited with the snapshot id (BR1.13).
4. This workflow is the **mechanism**. Scheduling, retention (7 daily / 4 weekly), the monthly drill and the restore API belong to U9's C15.

## State machines

### Project lifecycle

```mermaid
stateDiagram-v2
  [*] --> NotStarted
  NotStarted --> Initializing
  Initializing --> Active
  Initializing --> Error
  Active --> Working
  Working --> Active
  Active --> WaitingForApproval
  Working --> WaitingForApproval
  WaitingForApproval --> WaitingForTrigger
  WaitingForTrigger --> Active
  Active --> Paused
  Working --> Paused
  WaitingForApproval --> Paused
  WaitingForTrigger --> Paused
  Paused --> Active
  Active --> Error
  Working --> Error
  Paused --> Error
  Error --> Paused
  Error --> Active
  Active --> [*]
```

`Paused` and `Error` are reversible by the owner; nothing is deleted on any transition.

### Instagram connection

```mermaid
stateDiagram-v2
  [*] --> Disconnected
  Disconnected --> Connected : owner authorises
  Connected --> Revoked : token revoked
  Connected --> Error : check failed
  Revoked --> Connected : re-authorise
  Error --> Connected : re-authorise
  Error --> Disconnected : owner disconnects
  Revoked --> Disconnected : owner disconnects
```

While the state is not `Connected`, publishing is refused before any provider call (BR1.10).

## Derived ER diagram

```mermaid
erDiagram
  Project ||--|| ProjectSettings : has
  Project ||--|| LifecycleState : has
  Project ||--o| InstagramConnection : owns
  Project ||--o{ Secret : owns
  Project ||--o{ ActivityEntry : records
```

## Derived rules summary

| Rule | Applies to | Outcome |
|---|---|---|
| BR1.1 | every project call | refuse without scope |
| BR1.2 | every request | refuse without a live session |
| BR1.3 | project create/update | refuse invalid fields |
| BR1.4 | lifecycle | refuse illegal transition |
| BR1.5 | pause | keep all data and the connection |
| BR1.6 | business model | keep history |
| BR1.7 | secret write/read | ciphertext at rest, memory only |
| BR1.8 | logs, errors, responses | redact |
| BR1.9 | connect | one account per project |
| BR1.10 | publish gate | block until Connected |
| BR1.11 | any mutation | one immutable audit entry |
| BR1.12 | snapshot import | full identity-preserving restore |
| BR1.13 | restore | owner-only, audited |
| BR1.14 | project list | owner's projects only |

## Edge cases

- A project created and paused before any Instagram connection: valid; the connection row is simply absent.
- A connection attempted while another project holds the account: refused, no partial row.
- A secret write that fails encryption: nothing is stored; the previous ciphertext remains.
- A snapshot import with a bad checksum: nothing is applied.
- Two sessions for the same owner: both valid until expiry; revoking one does not revoke the other unless revocation targets both.
