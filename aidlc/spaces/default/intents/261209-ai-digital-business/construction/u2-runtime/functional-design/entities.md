# Entities — U2 Runtime

The records U2 owns: jobs, provider selection, the money gate and stored media. Every project-scoped record carries `projectId`.

Sources: `inception/units-generation/unit-of-work.md` (U2 Runtime), `inception/requirements-analysis/requirements.md` (FR3, FR8, FR11), `inception/domain-design/components.md` (AgentRuntime, ProviderHub, Ledger, MediaStore), and the contracts C4–C7 in `inception/contract-design/contract-summary.md`.

```yaml
entities:
  - name: Job
    description: One asynchronous unit of work with a visible status.
    attributes:
      - {name: jobId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: kind, type: string, required: true}
      - {name: status, type: enum, required: true, values: [queued, running, succeeded, failed, timed_out, cancelled]}
      - {name: attempt, type: integer, required: true, default: 1, min: 1, max: 3}
      - {name: leasedUntil, type: timestamp, required: false}
      - {name: startedAt, type: timestamp, required: false}
      - {name: finishedAt, type: timestamp, required: false}
      - {name: lastError, type: string, required: false}
    constraints:
      - "a job is leased by one worker at a time; an expired lease returns it to queued"
      - "attempt never exceeds 3"

  - name: ProviderConfig
    description: The task→capability map and the ordered providers per capability.
    attributes:
      - {name: projectId, type: identifier, required: true}
      - {name: capability, type: enum, required: true, values: [reasoning, copy, image, video, search, render]}
      - {name: providers, type: array, required: true}
      - {name: taskTypes, type: array, required: true}
    constraints:
      - "unique on (projectId, capability)"
      - "selection follows this order; a cheaper provider is used only on an equal or higher quality score"

  - name: QualityEvaluation
    description: A measured score for a provider on a capability.
    attributes:
      - {name: evaluationId, type: identifier, required: true, unique: true}
      - {name: capability, type: enum, required: true}
      - {name: provider, type: string, required: true}
      - {name: score, type: number, required: true, min: 0, max: 1}
      - {name: basis, type: string, required: true}
      - {name: evaluatedAt, type: timestamp, required: true}
      - {name: expiresAt, type: timestamp, required: true}
    constraints:
      - "a score older than 30 days is stale: treated as unknown, so selection falls back to the configured order (cold-start behaviour), never to a stale winner"
      - "basis names the sampled tasks and who judged them (owner or independent evaluator)"

  - name: CostEstimate
    description: The pre-call estimate that becomes the reservation.
    attributes:
      - {name: estimateId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: capability, type: enum, required: true}
      - {name: estimateMinor, type: integer, required: true, min: 0}
      - {name: ceilingMinor, type: integer, required: true, min: 0}

  - name: CapState
    description: The portfolio lifetime total and the per-project daily totals.
    attributes:
      - {name: capRowId, type: identifier, required: true, unique: true}
      - {name: scope, type: enum, required: true, values: [portfolio, project]}
      - {name: projectId, type: identifier, required: false}
      - {name: day, type: string, required: false}
      - {name: limitMinor, type: integer, required: true}
      - {name: spentMinor, type: integer, required: true, default: 0}
      - {name: reservedMinor, type: integer, required: true, default: 0}
    constraints:
      - "one portfolio row; one row per (projectId, day)"
      - "day is the Indian calendar day, derived as YYYY-MM-DD of `now` in Asia/Kolkata (UTC+05:30); the daily cap resets at 00:00 IST"
      - "a reservation stores capRowId of both rows, so settle, expiry and hold always address the row that was drawn"
      - "spentMinor is only ever increased by a settlement, never by an estimate"

  - name: Reservation
    description: The atomic claim against both caps before a provider call.
    attributes:
      - {name: reservationId, type: identifier, required: true, unique: true}
      - {name: estimateId, type: identifier, required: true}
      - {name: projectId, type: identifier, required: true}
      - {name: operationRef, type: string, required: true}
      - {name: reservedMinor, type: integer, required: true, min: 0}
      - {name: drawnPortfolioRow, type: identifier, required: true}
      - {name: drawnProjectDay, type: identifier, required: true}
      - {name: expiresAt, type: timestamp, required: true}
      - {name: expiredAt, type: timestamp, required: false}
      - {name: settledAt, type: timestamp, required: false}
      - {name: releasedAt, type: timestamp, required: false}
    constraints:
      - "unique on (projectId, operationRef): the same reference in two projects is two different operations"
      - "the row is claimed in step 1 with projectId, operationRef and expiresAt only; estimateId, reservedMinor and the two drawn rows are written in the same transaction before commit, and a CHECK refuses a committed row with them null"
      - "expiry, settle and release adjust exactly the two rows named in drawnPortfolioRow and drawnProjectDay"
      - "expiredAt is set once per hold cycle by the sweep; only a renewal that re-applies the hold on the same two rows and clears expiredAt in the same transaction may unset it; a settle after expiry adds spend only and never returns the hold again"
      - "an open reservation may close as settled or released; a released reservation may later close as settled when the provider confirms a charge (a correction), which sets settledAt and leaves releasedAt as the history of the wrong release"

  - name: Settlement
    description: The immutable record of one settle. The source of truth for what a call cost.
    attributes:
      - {name: settlementId, type: identifier, required: true, unique: true}
      - {name: reservationId, type: identifier, required: true, unique: true}
      - {name: operationRef, type: string, required: true}
      - {name: projectId, type: identifier, required: true}
      - {name: actualMinor, type: integer, required: true, min: 0}
      - {name: overageMinor, type: integer, required: true, min: 0, default: 0}
      - {name: hardLimitBreached, type: boolean, required: true, default: false}
      - {name: lateSettlement, type: boolean, required: true, default: false}
      - {name: correctsRelease, type: boolean, required: true, default: false}
      - {name: providerRef, type: string, required: true}
      - {name: settledAt, type: timestamp, required: true}
    constraints:
      - "unique on reservationId; also unique on (projectId, operationRef)"
      - "written in the same transaction as the cap update; never updated"
      - "a replay reads this row and returns it; it never recomputes or re-books"

  - name: OpsHold
    description: The conservative amount held against both caps while a money exception is open.
    attributes:
      - {name: holdId, type: identifier, required: true, unique: true}
      - {name: exceptionId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: heldMinor, type: integer, required: true, min: 0}
      - {name: drawnPortfolioRow, type: identifier, required: true}
      - {name: drawnProjectDay, type: identifier, required: true}
      - {name: openedAt, type: timestamp, required: true}
      - {name: releasedAt, type: timestamp, required: false}
    constraints:
      - "opening an exception adds heldMinor to reserved_minor on drawnPortfolioRow and drawnProjectDay only for the part the reservation no longer holds: if the reservation is still open its own hold already covers it, and if it expired the hold is re-applied to the same two rows"
      - "the hold carries the reservation's two row anchors, so resolving on a later day returns the money to the day that spent it, never to today"
      - "resolve subtracts heldMinor from those two rows and adds the actual to spent in one transaction; a hold is never released on assumption"

  - name: Overage
    description: The record of a settlement above its reservation, and the owner's acknowledgement of it.
    attributes:
      - {name: overageId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: reservationId, type: identifier, required: true, unique: true}
      - {name: deltaMinor, type: integer, required: true, min: 0}
      - {name: hardLimitBreached, type: boolean, required: true, default: false}
      - {name: openedAt, type: timestamp, required: true}
      - {name: acknowledgedAt, type: timestamp, required: false}
    constraints:
      - "one row per reservation"
      - "reserve refuses with OVERAGE_UNACKNOWLEDGED while any row for the project has acknowledgedAt null"

  - name: OverCapAuthorization
    description: The owner's permission for exactly one named operation beyond a cap.
    attributes:
      - {name: authorizationId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: operationRef, type: string, required: true}
      - {name: capKind, type: enum, required: true, values: [portfolio_lifetime, project_daily]}
      - {name: amountMinor, type: integer, required: true, min: 0}
      - {name: issuedAt, type: timestamp, required: true}
      - {name: consumedAt, type: timestamp, required: false}
    constraints:
      - "unique on (projectId, operationRef): one authorization per project operation"
      - "consumedAt is set in the same transaction as the over-cap reservation; a consumed authorization cannot be used again"

  - name: Operation
    description: A dispatched provider call that has not settled yet.
    attributes:
      - {name: operationRef, type: string, required: true}
      - {name: jobId, type: identifier, required: false}
      - {name: projectId, type: identifier, required: true}
      - {name: provider, type: string, required: true}
      - {name: model, type: string, required: false}
      - {name: qualityEvidence, type: map, required: false}
      - {name: usage, type: map, required: false}
      - {name: state, type: enum, required: true, values: [dispatched, settled, released, exception]}
      - {name: dispatchedAt, type: timestamp, required: true}
    constraints:
      - "unique on (projectId, operationRef): one operation per project reference"

  - name: MoneyException
    description: A dispatched call whose cost could not be read.
    attributes:
      - {name: exceptionId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: operationRef, type: string, required: true}
      - {name: openedAt, type: timestamp, required: true}
      - {name: resolvedAt, type: timestamp, required: false}
      - {name: ownerNote, type: string, required: false}
    constraints:
      - "at most one open exception per (projectId, operationRef): a partial unique index where resolvedAt is null"
      - "opening is idempotent under the reservation lock: a second or concurrent open returns the existing open exception and creates no second OpsHold"
      - "an open exception blocks new reservations for its project and places an OpsHold against the portfolio cap too"
      - "it is never closed by assuming zero cost"

  - name: MediaObject
    description: One stored file, project-scoped.
    attributes:
      - {name: mediaId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: kind, type: enum, required: true, values: [image, carousel_slide, reel, product_file]}
      - {name: key, type: string, required: true}
      - {name: bytes, type: integer, required: true}
      - {name: contentType, type: string, required: true}
      - {name: ownerKind, type: string, required: true}
      - {name: ownerId, type: string, required: true}
      - {name: expiresAt, type: timestamp, required: false}
      - {name: retentionDays, type: integer, required: false}
    constraints:
      - "key is projects/<projectId>/<kind>/<mediaId>"
      - "a read from another project is NotFound"

  - name: DeliveryGrant
    description: A private expiring link to one media object.
    attributes:
      - {name: grantId, type: identifier, required: true, unique: true}
      - {name: projectId, type: identifier, required: true}
      - {name: mediaId, type: identifier, required: true}
      - {name: expiresAt, type: timestamp, required: true}
      - {name: maxDownloads, type: integer, required: true, min: 1}
      - {name: downloads, type: integer, required: true, default: 0}
    constraints:
      - "created only after requireOwnedProject confirms the media belongs to the session's project"
      - "the download count increments with `UPDATE … SET downloads = downloads + 1 WHERE id = $ AND downloads < max_downloads AND expires_at > now() RETURNING …`; a zero-row update is the refusal, so two concurrent readers cannot both take the last download"
```

## Summary

Fourteen records. The money chain is `Job → Operation → Reservation → CapState`, with `Settlement` as the immutable proof of what was booked, `Overage` as the pause the owner must acknowledge, and `OpsHold` as the portfolio-wide hold that an unknown charge creates. `MoneyException` is the only lawful way out when a dispatched call's cost cannot be read. `MediaObject` and `DeliveryGrant` keep stored files inside their project, and `ProviderConfig`/`QualityEvaluation` make provider choice a recorded decision rather than an implicit default.
