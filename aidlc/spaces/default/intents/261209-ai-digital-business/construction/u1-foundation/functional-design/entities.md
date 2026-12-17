# Entities — U1 Foundation

The records U1 owns. Every project-scoped record carries `projectId`; nothing in this unit reads another unit's table.

Unit definition: `inception/units-generation/unit-of-work.md` (U1 Foundation). Contracts for its boundaries: `inception/contract-design/contract-summary.md` (C1, C2, C3).

```yaml
entities:
  - name: Project
    description: One business the owner runs. The root of tenancy.
    attributes:
      - {name: projectId, type: identifier, required: true, unique: true}
      - {name: ownerId, type: identifier, required: true}
      - {name: name, type: string, required: true, min: 1, max: 80}
      - {name: niche, type: string, required: true, min: 1, max: 200}
      - {name: businessModel, type: enum, required: true, values: [affiliate, own_product, content, both]}
      - {name: autonomyMode, type: enum, required: true, values: [Advisory, Assisted, Autonomous], default: Assisted}
      - {name: createdAt, type: timestamp, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "name and niche are trimmed and must not be blank"
      - "businessModel is fixed at creation; changing it needs a settings update and an audit entry"
    relationships:
      - {to: ProjectSettings, cardinality: "1 to 1", direction: owns}
      - {to: LifecycleState, cardinality: "1 to 1", direction: owns}
      - {to: InstagramConnection, cardinality: "1 to 0..1", direction: owns}
      - {to: Secret, cardinality: "1 to many", direction: owns}
      - {to: ActivityEntry, cardinality: "1 to many", direction: owns}

  - name: ProjectSettings
    description: The per-project switches the console edits.
    attributes:
      - {name: projectId, type: identifier, required: true, unique: true}
      - {name: postingCadence, type: string, required: false, default: "daily"}
      - {name: approvalSlaHours, type: integer, required: true, min: 1, max: 168, default: 24}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "one settings row per project; a missing row is created with defaults on first read"

  - name: LifecycleState
    description: Where the project is in its life. Constrained to the frozen vocabulary.
    attributes:
      - {name: projectId, type: identifier, required: true, unique: true}
      - {name: state, type: enum, required: true, values: [Not Started, Initializing, Active, Working, Waiting for Approval, Waiting for Trigger, Paused, Error]}
      - {name: reason, type: string, required: true, max: 280}
      - {name: changedAt, type: timestamp, required: true}
    constraints:
      - "Paused never deletes data and never disconnects Instagram"
      - "a move to Error requires a non-empty reason"

  - name: Session
    description: An authenticated owner session. One owner account, many sessions.
    attributes:
      - {name: sessionId, type: identifier, required: true, unique: true}
      - {name: ownerId, type: identifier, required: true}
      - {name: issuedAt, type: timestamp, required: true}
      - {name: expiresAt, type: timestamp, required: true}
      - {name: revokedAt, type: timestamp, required: false}
    constraints:
      - "an expired or revoked session authenticates nothing"

  - name: Secret
    description: A project-scoped credential, encrypted at rest.
    attributes:
      - {name: secretId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: kind, type: enum, required: true, values: [instagram_token, payment_key, provider_key]}
      - {name: ciphertext, type: binary, required: true}
      - {name: keyVersion, type: integer, required: true}
      - {name: updatedAt, type: timestamp, required: true}
    constraints:
      - "unique on (projectId, kind)"
      - "plaintext never leaves the decrypt call and is never logged"

  - name: InstagramConnection
    description: The binding between one project and one Instagram account.
    attributes:
      - {name: projectId, type: identifier, required: true, unique: true}
      - {name: providerAccountId, type: string, required: true, unique: true}
      - {name: username, type: string, required: true}
      - {name: state, type: enum, required: true, values: [Disconnected, Connected, Revoked, Error]}
      - {name: connectedAt, type: timestamp, required: false}
      - {name: lastCheckedAt, type: timestamp, required: false}
    constraints:
      - "providerAccountId is globally unique: one account serves one project"
      - "one connection row per project"

  - name: ActivityEntry
    description: An append-only audit record.
    attributes:
      - {name: entryId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: false}
      - {name: actor, type: enum, required: true, values: [owner, system, worker]}
      - {name: action, type: string, required: true, max: 80}
      - {name: subjectKind, type: string, required: true}
      - {name: subjectId, type: string, required: true}
      - {name: details, type: map, required: false}
      - {name: occurredAt, type: timestamp, required: true}
    constraints:
      - "write-once: never updated, never deleted"
      - "projectId is present for every project action; null only for portfolio-level events"

relationships:
  - {from: Project, to: ProjectSettings, cardinality: "1 to 1"}
  - {from: Project, to: LifecycleState, cardinality: "1 to 1"}
  - {from: Project, to: InstagramConnection, cardinality: "1 to 0..1"}
  - {from: Project, to: Secret, cardinality: "1 to many"}
  - {from: Project, to: ActivityEntry, cardinality: "1 to many"}
```

## Summary

Seven records. `Project` is the tenancy root; everything else hangs from it except `Session`, which belongs to the owner. `Secret` and `InstagramConnection` are separated deliberately: the credential is encrypted and never read by other units, while the connection's state and account id are readable through U1's repository. `ActivityEntry` is the only table that is never updated.

**Read projection (C1 shape).** `ProjectRepo.get` and `ProjectRepo.list` return a `Project` carrying `lifecycle` and `lifecycleReason`, composed from the `LifecycleState` row; `setLifecycle` writes that row and returns the updated `Project`. Consumers therefore always see the C1 shape, and the state row is internal to U1.
