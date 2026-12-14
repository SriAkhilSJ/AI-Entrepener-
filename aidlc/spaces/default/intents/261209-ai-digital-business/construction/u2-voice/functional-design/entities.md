# Entities — u2-voice

## Sources

- `inception/units-generation/unit-of-work.md` — u2-voice's definition, its done-when, and its place after u1.
- `inception/requirements-analysis/requirements.md` — FR7 (publishing), FR12 (guardrails at publish), FR13 (pausing), FR11 (the chronicle).
- `inception/domain-design/components.md` — the Publisher component, its entities (`Publication`, `AccountLink`) and its dependencies.
- `inception/contract-design/contract-summary.md` — C1 (work handed out), C2 (result reported), C21 (facts read from the platform).

```yaml
entities:
  - name: AccountLink
    description: >
      The single Instagram connection. Holds the encrypted token and the state the
      connection screens read. One row per platform account; version one has one.
    owner: Publisher
    attributes:
      - name: accountLinkId
        type: identifier
        required: true
        unique: true
      - name: platform
        type: enum
        required: true
        values: [instagram]
        default: instagram
      - name: accountRef
        type: text
        required: true
        description: the platform's own account id, as returned by the API
      - name: displayName
        type: text
        required: false
        description: the handle shown on the connection screen
      - name: tokenCiphertext
        type: text
        required: false
        description: the access token, encrypted at rest (S8); absent exactly when no token is stored, never logged, never returned
      - name: tokenExpiresAt
        type: timestamp
        required: false
        description: when the token stops being accepted; present exactly when a token is stored
      - name: state
        type: enum
        required: true
        values: [not_connected, connected, needs_reauthorisation]
        default: not_connected
        description: >
          the one vocabulary the screens use (BR1.2). Disconnecting destroys the
          token and returns to not_connected; a token the platform refuses lands in
          needs_reauthorisation. There is no fourth word.
      - name: lastCommentReadAt
        type: timestamp
        required: false
        description: the cursor for comments — the instant of the newest comment already stored
      - name: lastCheckedAt
        type: timestamp
        required: false
      - name: createdAt
        type: timestamp
        required: true
      - name: updatedAt
        type: timestamp
        required: true
    constraints:
      - at most one row in any state (version one has a single account)
      - tokenCiphertext and tokenExpiresAt are both present or both absent
      - state connected requires a token; state not_connected forbids one
      - tokenCiphertext is never readable by any handler; only the publish path decrypts it
    relationships:
      - to: Publication
        cardinality: one-to-many
        direction: AccountLink has many Publication

  - name: Publication
    description: >
      One attempt to put one item on the platform. The record of what was sent,
      what came back, and which attempt it belongs to, so a repeated answer is
      never a second post.
    owner: Publisher
    attributes:
      - name: publicationId
        type: identifier
        required: true
        unique: true
      - name: queueItemId
        type: reference
        required: true
        references: QueueItem (u1)
      - name: attemptId
        type: reference
        required: true
        references: Attempt (u1)
        unique: true
        description: one publication per attempt; the guard against a second post
      - name: kind
        type: enum
        required: true
        values: [post, reply, listing, link]
      - name: platformPostId
        type: text
        required: false
        description: the platform's id for what was posted; present only on success
      - name: platformCommentId
        type: text
        required: false
        description: for a reply, the comment it answers
      - name: state
        type: enum
        required: true
        values: [pending, posted, failed, unknown]
        default: pending
      - name: failureReason
        type: text
        required: false
        description: one plain sentence; present only on failed or unknown
      - name: attemptedAt
        type: timestamp
        required: true
      - name: resolvedAt
        type: timestamp
        required: false
      - name: lastReachReadAt
        type: timestamp
        required: false
        description: the cursor for reach — when this post's figures were last read
      - name: reachReads
        type: integer
        required: true
        default: 0
        description: how many times reach has been read; drives the 6-hourly-then-daily cadence
      - name: confirmedByOwner
        type: boolean
        required: true
        default: false
        description: >
          true when the owner answered "it posted" for an attempt whose outcome was
          unknown; the platform id is unknown, so reads for that post are skipped
    constraints:
      - state posted carries platformPostId, unless confirmedByOwner is true, in which case both platformPostId and failureReason are absent
      - state failed carries failureReason and no platformPostId
      - state unknown carries no platformPostId; failureReason may hold u1's sentence
      - attemptId is unique, so a retried report can never make a second Publication
      - state posted is terminal
      - a Publication is resolved by the platform's answer, by this unit's own reconciliation (BR2.6), or by the owner's "did it post?" answer
    relationships:
      - to: AccountLink
        cardinality: many-to-one
        direction: Publication belongs to one AccountLink

  - name: ConnectionCheck
    description: >
      The last thing the platform said about the token, kept so the screens can
      explain a failure without calling the platform on every page load.
    owner: Publisher
    attributes:
      - name: connectionCheckId
        type: identifier
        required: true
        unique: true
      - name: accountLinkId
        type: reference
        required: true
        references: AccountLink
      - name: outcome
        type: enum
        required: true
        values: [ok, expired, revoked, unreachable]
      - name: detail
        type: text
        required: false
        description: the platform's own message, trimmed; never a token or a URL with one
      - name: checkedAt
        type: timestamp
        required: true
    constraints:
      - the newest ConnectionCheck decides the sentence the banner shows
    relationships:
      - to: AccountLink
        cardinality: many-to-one
        direction: ConnectionCheck belongs to one AccountLink
```

## Summary

Three entities, and only three, because Instagram trust is the whole unit:

| Entity | Why it exists |
|---|---|
| **AccountLink** | One connection, one encrypted token, one state the screens read. Without it nothing may post. |
| **Publication** | One row per attempt, with a unique `attemptId`. This is the mechanical reason a repeated answer cannot become a second post. |
| **ConnectionCheck** | Why the connection looks the way it does, recorded when the platform answers, so the banner does not need a live call. |

Comments and reach snapshots are **not** owned here. They are `Comment` and `ReachSnapshot` in u1's MetricsVault; this unit only writes them through C21 (`publishFact`). Site visits are u4's (C16). Nothing here can double-count a funnel step.

Images and product files are references, not rows: `imageRef` on the queue item points at object storage, and this unit only turns it into a public link at publish time.
