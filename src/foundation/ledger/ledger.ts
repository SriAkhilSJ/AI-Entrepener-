/**
 * The Ledger (u2-runtime): the money gate.
 *
 * Reserve, settle, release, expiry, overage, ops holds, money exceptions and
 * single-use over-cap authorizations, all against the real database in one
 * transaction per operation. Cap rows are moved only under a conditional UPDATE
 * (both rows or neither), and every refusal rolls the whole transaction back.
 */

import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';

import { openDb, withTransaction, type Db, type Tx } from '../../db/client';
import { logger } from '../../shared/logger';
import { appendAudit } from '../audit/writer';
import { asProjectId } from '../db/tenancy';

export type CapError =
  | { code: 'CAP_REACHED'; cap: 'portfolio_lifetime' | 'project_daily'; remainingMinor: number }
  | { code: 'MONEY_EXCEPTION_OPEN' }
  | { code: 'OVERAGE_UNACKNOWLEDGED' }
  | { code: 'OVER_CAP_NOT_AUTHORIZED' }
  | { code: 'UNKNOWN_OPERATION' };

export type CapKind = 'portfolio_lifetime' | 'project_daily';

export type ReleaseProof = 'pre_send' | 'provider_confirmed';

export type ReservationResult = {
  reservationId: string;
  expiresAt: Date;
};

export type SettlementResult = {
  settlementId: string;
  actualMinor: number;
  overageMinor: number;
  hardLimitBreached: boolean;
  lateSettlement: boolean;
  correctsRelease: boolean;
};

/** Defaults when no cap row exists yet: ₹500 lifetime, ₹10 per project per day. */
export const DEFAULT_PORTFOLIO_LIMIT_MINOR = 50_000;
export const DEFAULT_PROJECT_DAILY_LIMIT_MINOR = 1_000;

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const CAPABILITY_TIMEOUT_SECONDS: Record<string, number> = {
  reasoning: 120,
  image: 180,
  video: 600,
  search: 20,
  render: 300,
  copy: 120,
};

/** A typed failure the caller can branch on. */
export class LedgerError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'LedgerError';
    this.code = code;
  }
}

/** Thrown inside a transaction to roll it back and hand back a CapError. */
class RefusalSignal extends Error {
  constructor(readonly error: CapError) {
    super(error.code);
    this.name = 'RefusalSignal';
  }
}

/** Thrown inside a transaction to roll it back and return a value (e.g. raced settlement). */
class RollbackSignal extends Error {
  constructor(readonly value: unknown) {
    super('rollback');
    this.name = 'RollbackSignal';
  }
}

type RawResult = {
  rows?: unknown;
};

async function rows<T>(executor: Db | Tx, statement: SQL): Promise<T[]> {
  const result = (await executor.execute(statement)) as unknown;
  if (Array.isArray(result)) return result as T[];
  const candidate = result as RawResult | null;
  if (candidate && Array.isArray(candidate.rows)) return candidate.rows as T[];
  return [];
}

async function withLedgerTx<T>(work: (tx: Tx, now: Date) => Promise<T>): Promise<T> {
  const db = await openDb();
  const now = new Date();
  return withTransaction(db, (tx) => work(tx, now));
}

function istDay(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

type ReservationRow = {
  reservation_id: string;
  estimate_id: string;
  project_id: string;
  operation_ref: string;
  reserved_minor: number | null;
  drawn_portfolio_row: string | null;
  drawn_project_day: string | null;
  expires_at_ms: number | string;
  is_expired: boolean;
  is_settled: boolean;
  is_released: boolean;
};

type SettlementRow = {
  settlement_id: string;
  actual_minor: number | string;
  overage_minor: number | string;
  hard_limit_breached: boolean;
  late_settlement: boolean;
  corrects_release: boolean;
};

type CapRow = {
  cap_row_id: string;
  scope: string;
  limit_minor: number | string;
  spent_minor: number | string;
  reserved_minor: number | string;
};

function toSettlement(row: SettlementRow): SettlementResult {
  return {
    settlementId: row.settlement_id,
    actualMinor: Number(row.actual_minor),
    overageMinor: Number(row.overage_minor),
    hardLimitBreached: Boolean(row.hard_limit_breached),
    lateSettlement: Boolean(row.late_settlement),
    correctsRelease: Boolean(row.corrects_release),
  };
}

async function appendLedgerAudit(
  tx: Tx,
  projectId: string,
  action: string,
  subjectKind: string,
  subjectId: string,
  details: Record<string, unknown>,
  occurredAt: Date,
): Promise<void> {
  // `audit_entry.project_id` references `project`; a ledger row may be exercised
  // against a project id that exists only in the ledger tables, so audit only
  // when the project row is present (which is always true in the app).
  const found = await rows<{ present: number }>(
    tx,
    sql`select 1 as present from project where project_id = ${projectId} limit 1`,
  );
  if (found.length === 0) return;
  await appendAudit(tx, {
    projectId: asProjectId(projectId),
    actor: 'worker',
    action,
    subjectKind,
    subjectId,
    details,
    occurredAt,
  });
}

async function lockReservation(
  tx: Tx,
  projectId: string,
  operationRef: string,
): Promise<ReservationRow | null> {
  const found = await rows<ReservationRow>(
    tx,
    sql`
      select
        reservation_id,
        estimate_id,
        project_id,
        operation_ref,
        reserved_minor,
        drawn_portfolio_row,
        drawn_project_day,
        (extract(epoch from expires_at) * 1000)::double precision as expires_at_ms,
        (expired_at is not null) as is_expired,
        (settled_at is not null) as is_settled,
        (released_at is not null) as is_released
      from reservation
      where project_id = ${projectId} and operation_ref = ${operationRef}
      for update
    `,
  );
  return found[0] ?? null;
}

async function settlementByReservation(
  tx: Tx,
  reservationId: string,
): Promise<SettlementResult | null> {
  const found = await rows<SettlementRow>(
    tx,
    sql`
      select
        settlement_id,
        actual_minor,
        overage_minor,
        hard_limit_breached,
        late_settlement,
        corrects_release
      from settlement
      where reservation_id = ${reservationId}
      limit 1
    `,
  );
  const row = found[0];
  return row ? toSettlement(row) : null;
}

async function recordedAmount(tx: Tx, row: ReservationRow): Promise<number> {
  if (row.reserved_minor !== null) return Number(row.reserved_minor);
  const estimate = await rows<{ estimate_minor: number | string }>(
    tx,
    sql`select estimate_minor from cost_estimate where estimate_id = ${row.estimate_id} limit 1`,
  );
  const first = estimate[0];
  return first ? Number(first.estimate_minor) : 0;
}

async function ensureCapRows(
  tx: Tx,
  projectId: string,
  now: Date,
): Promise<{ portfolioRowId: string; projectDayRowId: string }> {
  const day = istDay(now);
  await rows(
    tx,
    sql`
      insert into cap_state (cap_row_id, scope, project_id, day, limit_minor)
      values (${randomUUID()}, 'portfolio', null, null, ${DEFAULT_PORTFOLIO_LIMIT_MINOR})
      on conflict do nothing
    `,
  );
  await rows(
    tx,
    sql`
      insert into cap_state (cap_row_id, scope, project_id, day, limit_minor)
      values (${randomUUID()}, 'project', ${projectId}, ${day}, ${DEFAULT_PROJECT_DAILY_LIMIT_MINOR})
      on conflict do nothing
    `,
  );
  const portfolio = await rows<{ cap_row_id: string }>(
    tx,
    sql`select cap_row_id from cap_state where scope = 'portfolio' and project_id is null and day is null limit 1`,
  );
  const daily = await rows<{ cap_row_id: string }>(
    tx,
    sql`select cap_row_id from cap_state where scope = 'project' and project_id = ${projectId} and day = ${day} limit 1`,
  );
  const p = portfolio[0];
  const d = daily[0];
  if (!p || !d) throw new LedgerError('DB_UNAVAILABLE', 'The cap rows could not be read.');
  return { portfolioRowId: p.cap_row_id, projectDayRowId: d.cap_row_id };
}

async function resolveDrawnRows(
  tx: Tx,
  row: ReservationRow,
  projectId: string,
  now: Date,
): Promise<{ portfolioRowId: string; projectDayRowId: string }> {
  if (row.drawn_portfolio_row && row.drawn_project_day) {
    return { portfolioRowId: row.drawn_portfolio_row, projectDayRowId: row.drawn_project_day };
  }
  return ensureCapRows(tx, projectId, now);
}

async function projectBlocked(tx: Tx, projectId: string): Promise<CapError | null> {
  const exception = await rows<{ hit: number }>(
    tx,
    sql`select 1 as hit from money_exception where project_id = ${projectId} and resolved_at is null limit 1`,
  );
  if (exception.length > 0) return { code: 'MONEY_EXCEPTION_OPEN' };

  const overage = await rows<{ hit: number }>(
    tx,
    sql`select 1 as hit from overage where project_id = ${projectId} and acknowledged_at is null limit 1`,
  );
  if (overage.length > 0) return { code: 'OVERAGE_UNACKNOWLEDGED' };
  return null;
}

async function applyCapCharge(
  tx: Tx,
  portfolioRowId: string,
  projectDayRowId: string,
  amountMinor: number,
): Promise<number> {
  const updated = await rows<{ cap_row_id: string }>(
    tx,
    sql`
      update cap_state
      set reserved_minor = reserved_minor + ${amountMinor}
      where cap_row_id in (${portfolioRowId}, ${projectDayRowId})
        and spent_minor + reserved_minor + ${amountMinor} <= limit_minor
      returning cap_row_id
    `,
  );
  return updated.length;
}

async function applyAuthorizedCharge(
  tx: Tx,
  portfolioRowId: string,
  projectDayRowId: string,
  amountMinor: number,
  mappedScope: 'portfolio' | 'project',
  authorizedAmountMinor: number,
): Promise<number> {
  const updated = await rows<{ cap_row_id: string }>(
    tx,
    sql`
      update cap_state
      set reserved_minor = reserved_minor + ${amountMinor}
      where cap_row_id in (${portfolioRowId}, ${projectDayRowId})
        and (
          spent_minor + reserved_minor + ${amountMinor} <= limit_minor
          or (
            scope = ${mappedScope}
            and spent_minor + reserved_minor + ${amountMinor} <= limit_minor + ${authorizedAmountMinor}
          )
        )
      returning cap_row_id
    `,
  );
  return updated.length;
}

async function capReached(
  tx: Tx,
  portfolioRowId: string,
  projectDayRowId: string,
  needMinor: number,
): Promise<Extract<CapError, { code: 'CAP_REACHED' }>> {
  const capRows = await rows<CapRow>(
    tx,
    sql`
      select cap_row_id, scope, limit_minor, spent_minor, reserved_minor
      from cap_state
      where cap_row_id in (${portfolioRowId}, ${projectDayRowId})
    `,
  );
  const portfolio = capRows.find((row) => row.cap_row_id === portfolioRowId);
  const daily = capRows.find((row) => row.cap_row_id === projectDayRowId);

  const portfolioRemaining = portfolio
    ? Math.max(
        0,
        Number(portfolio.limit_minor) - Number(portfolio.spent_minor) - Number(portfolio.reserved_minor),
      )
    : 0;
  const dailyRemaining = daily
    ? Math.max(0, Number(daily.limit_minor) - Number(daily.spent_minor) - Number(daily.reserved_minor))
    : 0;

  if (portfolioRemaining < needMinor) {
    return { code: 'CAP_REACHED', cap: 'portfolio_lifetime', remainingMinor: portfolioRemaining };
  }
  return { code: 'CAP_REACHED', cap: 'project_daily', remainingMinor: dailyRemaining };
}

async function closeExceptionAndHold(
  tx: Tx,
  projectId: string,
  operationRef: string,
  reservation: ReservationRow,
  note: string | undefined,
  now: Date,
): Promise<void> {
  const open = await rows<{ exception_id: string }>(
    tx,
    sql`
      select exception_id
      from money_exception
      where project_id = ${projectId} and operation_ref = ${operationRef} and resolved_at is null
      limit 1
      for update
    `,
  );
  const exception = open[0];
  if (!exception) return;

  const nowIso = now.toISOString();
  if (note !== undefined) {
    await rows(
      tx,
      sql`
        update money_exception
        set resolved_at = ${nowIso}::timestamptz, owner_note = ${note}
        where exception_id = ${exception.exception_id}
      `,
    );
  } else {
    await rows(
      tx,
      sql`
        update money_exception
        set resolved_at = ${nowIso}::timestamptz
        where exception_id = ${exception.exception_id}
      `,
    );
  }

  const holds = await rows<{
    hold_id: string;
    held_minor: number | string;
    drawn_portfolio_row: string;
    drawn_project_day: string;
  }>(
    tx,
    sql`
      select hold_id, held_minor, drawn_portfolio_row, drawn_project_day
      from ops_hold
      where exception_id = ${exception.exception_id} and released_at is null
      limit 1
      for update
    `,
  );
  const hold = holds[0];
  if (!hold) return;

  // The hold was added to the cap rows only when the reservation had already
  // been expired or released; undo exactly that add.
  if (reservation.is_expired || reservation.is_released) {
    await rows(
      tx,
      sql`
        update cap_state
        set reserved_minor = greatest(reserved_minor - ${Number(hold.held_minor)}, 0)
        where cap_row_id in (${hold.drawn_portfolio_row}, ${hold.drawn_project_day})
      `,
    );
  }
  await rows(
    tx,
    sql`update ops_hold set released_at = ${nowIso}::timestamptz where hold_id = ${hold.hold_id}`,
  );
}

/* -------------------------------------------------------------------------- *
 * Reserve
 * -------------------------------------------------------------------------- */

export async function reserve(
  projectId: string,
  capability: string,
  estimateMinor: number,
  ceilingMinor: number,
  operationRef: string,
  windowSeconds: number,
): Promise<ReservationResult | CapError> {
  try {
    return await withLedgerTx(async (tx, now) => {
      const handleExisting = async (
        row: ReservationRow,
      ): Promise<ReservationResult> => {
        const expiresMs = Number(row.expires_at_ms);
        const newExpiresAt = new Date(now.getTime() + windowSeconds * 1000);

        if (row.is_settled || row.is_released) {
          return { reservationId: row.reservation_id, expiresAt: new Date(expiresMs) };
        }
        if (!row.is_expired && expiresMs > now.getTime()) {
          return { reservationId: row.reservation_id, expiresAt: new Date(expiresMs) };
        }
        if (!row.is_expired) {
          // Window passed but not swept: extend without changing the hold.
          await rows(
            tx,
            sql`
              update reservation
              set expires_at = ${newExpiresAt.toISOString()}::timestamptz
              where reservation_id = ${row.reservation_id}
            `,
          );
          return { reservationId: row.reservation_id, expiresAt: newExpiresAt };
        }

        // Expired and swept renewal: guards, then re-apply the recorded amount.
        const blocked = await projectBlocked(tx, projectId);
        if (blocked) throw new RefusalSignal(blocked);

        const recorded = await recordedAmount(tx, row);
        const drawn = await resolveDrawnRows(tx, row, projectId, now);

        await tx.execute(sql`SAVEPOINT ledger_cap_sp`);
        const matched = await applyCapCharge(tx, drawn.portfolioRowId, drawn.projectDayRowId, recorded);
        if (matched !== 2) {
          await tx.execute(sql`ROLLBACK TO SAVEPOINT ledger_cap_sp`);
          const failure = await capReached(tx, drawn.portfolioRowId, drawn.projectDayRowId, recorded);
          throw new RefusalSignal(failure);
        }
        await tx.execute(sql`RELEASE SAVEPOINT ledger_cap_sp`);

        await rows(
          tx,
          sql`
            update reservation
            set expired_at = null, expires_at = ${newExpiresAt.toISOString()}::timestamptz
            where reservation_id = ${row.reservation_id}
          `,
        );
        await appendLedgerAudit(
          tx,
          projectId,
          'money.reserved',
          'reservation',
          row.reservation_id,
          { renewal: true, reservedMinor: recorded },
          now,
        );
        logger.info('money.reserved', {
          projectId,
          operationRef,
          reservationId: row.reservation_id,
          reservedMinor: recorded,
          renewal: true,
        });
        return { reservationId: row.reservation_id, expiresAt: newExpiresAt };
      };

      // 1. Serialise on the operation's reservation row when one exists.
      const existing = await lockReservation(tx, projectId, operationRef);
      if (existing) return handleExisting(existing);

      // 3. New work: guards first.
      const blocked = await projectBlocked(tx, projectId);
      if (blocked) throw new RefusalSignal(blocked);

      const reservationId = randomUUID();
      const estimateId = randomUUID();
      const expiresAt = new Date(now.getTime() + windowSeconds * 1000);
      const expiresIso = expiresAt.toISOString();

      const claimed = await rows<{ reservation_id: string }>(
        tx,
        sql`
          insert into reservation (reservation_id, estimate_id, project_id, operation_ref, expires_at)
          values (${reservationId}, ${estimateId}, ${projectId}, ${operationRef}, ${expiresIso}::timestamptz)
          on conflict (project_id, operation_ref) do nothing
          returning reservation_id
        `,
      );

      if (claimed.length === 0) {
        const raced = await lockReservation(tx, projectId, operationRef);
        if (!raced) throw new LedgerError('DB_UNAVAILABLE', 'The reservation claim was not readable.');
        return handleExisting(raced);
      }

      await rows(
        tx,
        sql`
          insert into cost_estimate (estimate_id, project_id, capability, estimate_minor, ceiling_minor)
          values (${estimateId}, ${projectId}, ${capability}, ${estimateMinor}, ${ceilingMinor})
        `,
      );

      const capRows = await ensureCapRows(tx, projectId, now);

      // 5. Both cap rows under a savepoint.
      await tx.execute(sql`SAVEPOINT ledger_cap_sp`);
      const matched = await applyCapCharge(
        tx,
        capRows.portfolioRowId,
        capRows.projectDayRowId,
        estimateMinor,
      );

      if (matched !== 2) {
        await tx.execute(sql`ROLLBACK TO SAVEPOINT ledger_cap_sp`);

        const authorizations = await rows<{
          authorization_id: string;
          cap_kind: string;
          amount_minor: number | string;
        }>(
          tx,
          sql`
            select authorization_id, cap_kind, amount_minor
            from over_cap_authorization
            where project_id = ${projectId}
              and operation_ref = ${operationRef}
              and consumed_at is null
            for update
          `,
        );
        const auth = authorizations[0];
        if (!auth) {
          const failure = await capReached(
            tx,
            capRows.portfolioRowId,
            capRows.projectDayRowId,
            estimateMinor,
          );
          throw new RefusalSignal(failure);
        }

        const mappedScope: 'portfolio' | 'project' | null =
          auth.cap_kind === 'portfolio_lifetime'
            ? 'portfolio'
            : auth.cap_kind === 'project_daily'
              ? 'project'
              : null;
        if (!mappedScope) throw new RefusalSignal({ code: 'OVER_CAP_NOT_AUTHORIZED' });

        const authorizedAmount = Number(auth.amount_minor);
        const authorizedMatch = await applyAuthorizedCharge(
          tx,
          capRows.portfolioRowId,
          capRows.projectDayRowId,
          estimateMinor,
          mappedScope,
          authorizedAmount,
        );
        if (authorizedMatch !== 2) {
          throw new RefusalSignal({ code: 'OVER_CAP_NOT_AUTHORIZED' });
        }

        const consumed = await rows<{ authorization_id: string }>(
          tx,
          sql`
            update over_cap_authorization
            set consumed_at = ${now.toISOString()}::timestamptz
            where authorization_id = ${auth.authorization_id} and consumed_at is null
            returning authorization_id
          `,
        );
        if (consumed.length !== 1) {
          throw new RefusalSignal({ code: 'OVER_CAP_NOT_AUTHORIZED' });
        }
        await appendLedgerAudit(
          tx,
          projectId,
          'money.over_cap_consumed',
          'operation',
          operationRef,
          {
            authorizationId: auth.authorization_id,
            capKind: auth.cap_kind,
            amountMinor: authorizedAmount,
          },
          now,
        );
        logger.info('money.over_cap_consumed', {
          projectId,
          operationRef,
          authorizationId: auth.authorization_id,
          capKind: auth.cap_kind,
          amountMinor: authorizedAmount,
        });
      } else {
        await tx.execute(sql`RELEASE SAVEPOINT ledger_cap_sp`);
      }

      // 6. Record the reservation.
      await rows(
        tx,
        sql`
          update reservation
          set
            estimate_id = ${estimateId},
            drawn_portfolio_row = ${capRows.portfolioRowId},
            drawn_project_day = ${capRows.projectDayRowId},
            reserved_minor = ${estimateMinor},
            expires_at = ${expiresIso}::timestamptz
          where reservation_id = ${reservationId}
        `,
      );

      await appendLedgerAudit(
        tx,
        projectId,
        'money.reserved',
        'reservation',
        reservationId,
        { reservedMinor: estimateMinor, capability },
        now,
      );
      logger.info('money.reserved', {
        projectId,
        operationRef,
        reservationId,
        reservedMinor: estimateMinor,
        capability,
      });

      return { reservationId, expiresAt };
    });
  } catch (err) {
    if (err instanceof RefusalSignal) return err.error;
    if (err instanceof RollbackSignal) return err.value as ReservationResult;
    throw err;
  }
}

/* -------------------------------------------------------------------------- *
 * Settle
 * -------------------------------------------------------------------------- */

async function settleInternal(
  projectId: string,
  operationRef: string,
  actualMinor: number,
  providerRef: string,
  note?: string,
): Promise<SettlementResult> {
  try {
    return await withLedgerTx(async (tx, now) => {
      const reservation = await lockReservation(tx, projectId, operationRef);
      if (!reservation) {
        throw new LedgerError('UNKNOWN_OPERATION', `No reservation for ${operationRef}.`);
      }

      const existing = await settlementByReservation(tx, reservation.reservation_id);
      if (existing) return existing;

      const nowIso = now.toISOString();
      const correctsRelease = reservation.is_released;
      const lateSettlement = now.getTime() >= Number(reservation.expires_at_ms);
      const reserved = await recordedAmount(tx, reservation);
      const drawn = await resolveDrawnRows(tx, reservation, projectId, now);
      const subtractReserved =
        !reservation.is_expired && !reservation.is_released ? reserved : 0;

      await rows(
        tx,
        sql`
          update cap_state
          set
            reserved_minor = greatest(reserved_minor - ${subtractReserved}, 0),
            spent_minor = spent_minor + ${actualMinor}
          where cap_row_id in (${drawn.portfolioRowId}, ${drawn.projectDayRowId})
        `,
      );

      const overageMinor = actualMinor > reserved ? actualMinor - reserved : 0;
      const hardLimitBreached = actualMinor * 2 > reserved * 3;
      const settlementId = randomUUID();

      const inserted = await rows<SettlementRow>(
        tx,
        sql`
          insert into settlement (
            settlement_id, reservation_id, project_id, operation_ref, actual_minor,
            overage_minor, hard_limit_breached, late_settlement, corrects_release,
            provider_ref, settled_at
          ) values (
            ${settlementId}, ${reservation.reservation_id}, ${projectId}, ${operationRef},
            ${actualMinor}, ${overageMinor}, ${hardLimitBreached}, ${lateSettlement},
            ${correctsRelease}, ${providerRef}, ${nowIso}::timestamptz
          )
          on conflict (reservation_id) do nothing
          returning
            settlement_id, actual_minor, overage_minor, hard_limit_breached,
            late_settlement, corrects_release
        `,
      );

      if (inserted.length === 0) {
        const raced = await settlementByReservation(tx, reservation.reservation_id);
        if (!raced) throw new LedgerError('DB_UNAVAILABLE', 'The settlement could not be read.');
        throw new RollbackSignal(raced);
      }
      const created = inserted[0];
      if (!created) throw new LedgerError('DB_UNAVAILABLE', 'The settlement wrote no row.');

      await rows(
        tx,
        sql`update reservation set settled_at = ${nowIso}::timestamptz where reservation_id = ${reservation.reservation_id}`,
      );
      await rows(
        tx,
        sql`
          update operation
          set state = 'settled'
          where project_id = ${projectId} and operation_ref = ${operationRef}
        `,
      );

      if (overageMinor > 0) {
        await rows(
          tx,
          sql`
            insert into overage (
              overage_id, project_id, reservation_id, delta_minor, hard_limit_breached, opened_at
            ) values (
              ${randomUUID()}, ${projectId}, ${reservation.reservation_id},
              ${overageMinor}, ${hardLimitBreached}, ${nowIso}::timestamptz
            )
            on conflict (reservation_id) do nothing
          `,
        );
        await appendLedgerAudit(
          tx,
          projectId,
          'money.overage',
          'settlement',
          settlementId,
          { overageMinor, hardLimitBreached, actualMinor, reservedMinor: reserved },
          now,
        );
      }

      if (hardLimitBreached) {
        await appendLedgerAudit(
          tx,
          projectId,
          'money.hard_limit_breached',
          'settlement',
          settlementId,
          { actualMinor, reservedMinor: reserved, overageMinor },
          now,
        );
        logger.warn('money.hard_limit_breached', {
          projectId,
          operationRef,
          settlementId,
          actualMinor,
          reservedMinor: reserved,
        });
      }

      await closeExceptionAndHold(tx, projectId, operationRef, reservation, note, now);

      logger.info('money.settled', {
        projectId,
        operationRef,
        settlementId,
        actualMinor,
        overageMinor,
        lateSettlement,
        correctsRelease,
      });

      return toSettlement(created);
    });
  } catch (err) {
    if (err instanceof RollbackSignal) return err.value as SettlementResult;
    throw err;
  }
}

export async function settle(
  projectId: string,
  operationRef: string,
  actualMinor: number,
  providerRef: string,
): Promise<SettlementResult> {
  return settleInternal(projectId, operationRef, actualMinor, providerRef);
}

/* -------------------------------------------------------------------------- *
 * Release
 * -------------------------------------------------------------------------- */

export async function release(
  projectId: string,
  operationRef: string,
  proof: ReleaseProof,
): Promise<{ released: boolean }> {
  if (proof !== 'pre_send' && proof !== 'provider_confirmed') {
    throw new LedgerError('REFUSED', 'A release requires proof: pre_send or provider_confirmed.');
  }

  return withLedgerTx(async (tx, now) => {
    const reservation = await lockReservation(tx, projectId, operationRef);
    if (!reservation) {
      throw new LedgerError('UNKNOWN_OPERATION', `No reservation for ${operationRef}.`);
    }
    if (reservation.is_settled) return { released: false };
    if (reservation.is_released) return { released: true };

    const nowIso = now.toISOString();
    if (!reservation.is_expired) {
      const reserved = await recordedAmount(tx, reservation);
      const drawn = await resolveDrawnRows(tx, reservation, projectId, now);

      await rows(
        tx,
        sql`
          update cap_state
          set reserved_minor = greatest(reserved_minor - ${reserved}, 0)
          where cap_row_id in (${drawn.portfolioRowId}, ${drawn.projectDayRowId})
        `,
      );

      // If an exception's hold was implicit in this reservation's reserved
      // amount, it now has to be applied to the cap rows explicitly.
      const open = await rows<{ exception_id: string }>(
        tx,
        sql`
          select exception_id
          from money_exception
          where project_id = ${projectId} and operation_ref = ${operationRef} and resolved_at is null
          limit 1
          for update
        `,
      );
      const exception = open[0];
      if (exception) {
        const holds = await rows<{
          hold_id: string;
          held_minor: number | string;
          drawn_portfolio_row: string;
          drawn_project_day: string;
        }>(
          tx,
          sql`
            select hold_id, held_minor, drawn_portfolio_row, drawn_project_day
            from ops_hold
            where exception_id = ${exception.exception_id} and released_at is null
            limit 1
            for update
          `,
        );
        const hold = holds[0];
        if (hold) {
          await rows(
            tx,
            sql`
              update cap_state
              set reserved_minor = reserved_minor + ${Number(hold.held_minor)}
              where cap_row_id in (${hold.drawn_portfolio_row}, ${hold.drawn_project_day})
            `,
          );
        }
      }
    }

    await rows(
      tx,
      sql`update reservation set released_at = ${nowIso}::timestamptz where reservation_id = ${reservation.reservation_id}`,
    );
    logger.info('money.released', {
      projectId,
      operationRef,
      reservationId: reservation.reservation_id,
      proof,
    });
    return { released: true };
  });
}

/* -------------------------------------------------------------------------- *
 * Expiry sweep
 * -------------------------------------------------------------------------- */

export async function sweepExpired(now: Date): Promise<{ expired: number }> {
  const nowIso = now.toISOString();
  return withLedgerTx(async (tx) => {
    const candidates = await rows<{ reservation_id: string }>(
      tx,
      sql`
        select r.reservation_id
        from reservation r
        where r.expires_at < ${nowIso}::timestamptz
          and r.expired_at is null
          and r.settled_at is null
          and r.released_at is null
          and r.reserved_minor is not null
          and not exists (
            select 1 from money_exception e
            where e.project_id = r.project_id
              and e.operation_ref = r.operation_ref
              and e.resolved_at is null
          )
      `,
    );

    let expired = 0;
    for (const candidate of candidates) {
      const locked = await rows<ReservationRow>(
        tx,
        sql`
          select
            reservation_id,
            estimate_id,
            project_id,
            operation_ref,
            reserved_minor,
            drawn_portfolio_row,
            drawn_project_day,
            (extract(epoch from expires_at) * 1000)::double precision as expires_at_ms,
            (expired_at is not null) as is_expired,
            (settled_at is not null) as is_settled,
            (released_at is not null) as is_released
          from reservation
          where reservation_id = ${candidate.reservation_id}
          for update
        `,
      );
      const row = locked[0];
      if (!row) continue;
      if (row.is_expired || row.is_settled || row.is_released) continue;
      if (row.reserved_minor === null) continue;
      if (!(Number(row.expires_at_ms) < now.getTime())) continue;

      const open = await rows<{ hit: number }>(
        tx,
        sql`
          select 1 as hit
          from money_exception
          where project_id = ${row.project_id}
            and operation_ref = ${row.operation_ref}
            and resolved_at is null
          limit 1
        `,
      );
      if (open.length > 0) continue;

      const drawn = await resolveDrawnRows(tx, row, row.project_id, now);
      await rows(
        tx,
        sql`
          update cap_state
          set reserved_minor = greatest(reserved_minor - ${Number(row.reserved_minor)}, 0)
          where cap_row_id in (${drawn.portfolioRowId}, ${drawn.projectDayRowId})
        `,
      );
      await rows(
        tx,
        sql`
          update reservation
          set expired_at = ${nowIso}::timestamptz
          where reservation_id = ${row.reservation_id}
        `,
      );
      expired += 1;
    }
    return { expired };
  });
}

/* -------------------------------------------------------------------------- *
 * Money exceptions and over-cap authorization
 * -------------------------------------------------------------------------- */

export async function openException(
  projectId: string,
  operationRef: string,
): Promise<{ exceptionId: string }> {
  return withLedgerTx(async (tx, now) => {
    const reservation = await lockReservation(tx, projectId, operationRef);
    if (!reservation) {
      throw new LedgerError('UNKNOWN_OPERATION', `No reservation for ${operationRef}.`);
    }

    const open = await rows<{ exception_id: string }>(
      tx,
      sql`
        select exception_id
        from money_exception
        where project_id = ${projectId} and operation_ref = ${operationRef} and resolved_at is null
        limit 1
      `,
    );
    const existing = open[0];
    if (existing) return { exceptionId: existing.exception_id };

    const exceptionId = randomUUID();
    const nowIso = now.toISOString();
    const inserted = await rows<{ exception_id: string }>(
      tx,
      sql`
        insert into money_exception (exception_id, project_id, operation_ref, opened_at)
        values (${exceptionId}, ${projectId}, ${operationRef}, ${nowIso}::timestamptz)
        on conflict do nothing
        returning exception_id
      `,
    );
    if (inserted.length === 0) {
      const raced = await rows<{ exception_id: string }>(
        tx,
        sql`
          select exception_id
          from money_exception
          where project_id = ${projectId} and operation_ref = ${operationRef} and resolved_at is null
          limit 1
        `,
      );
      const other = raced[0];
      if (other) return { exceptionId: other.exception_id };
    }

    const held = await recordedAmount(tx, reservation);
    const drawn = await resolveDrawnRows(tx, reservation, projectId, now);

    if (reservation.is_expired || reservation.is_released) {
      await rows(
        tx,
        sql`
          update cap_state
          set reserved_minor = reserved_minor + ${held}
          where cap_row_id in (${drawn.portfolioRowId}, ${drawn.projectDayRowId})
        `,
      );
    }

    await rows(
      tx,
      sql`
        insert into ops_hold (
          hold_id, exception_id, project_id, held_minor,
          drawn_portfolio_row, drawn_project_day, opened_at
        ) values (
          ${randomUUID()}, ${exceptionId}, ${projectId}, ${held},
          ${drawn.portfolioRowId}, ${drawn.projectDayRowId}, ${nowIso}::timestamptz
        )
      `,
    );

    logger.warn('money.exception_opened', {
      projectId,
      operationRef,
      exceptionId,
      heldMinor: held,
    });
    return { exceptionId };
  });
}

export async function resolveException(
  projectId: string,
  operationRef: string,
  actualMinor: number,
  note: string,
): Promise<SettlementResult> {
  return settleInternal(projectId, operationRef, actualMinor, 'owner_resolved', note);
}

export async function acknowledgeOverage(projectId: string): Promise<void> {
  await withLedgerTx(async (tx, now) => {
    const updated = await rows<{ overage_id: string }>(
      tx,
      sql`
        update overage
        set acknowledged_at = ${now.toISOString()}::timestamptz
        where project_id = ${projectId} and acknowledged_at is null
        returning overage_id
      `,
    );
    await appendLedgerAudit(
      tx,
      projectId,
      'OVERAGE_ACKNOWLEDGED',
      'project',
      projectId,
      { count: updated.length },
      now,
    );
    logger.info('OVERAGE_ACKNOWLEDGED', { projectId, count: updated.length });
  });
}

export async function authorizeOverCap(
  projectId: string,
  operationRef: string,
  capKind: CapKind,
  amountMinor: number,
): Promise<{ authorizationId: string }> {
  return withLedgerTx(async (tx, now) => {
    const authorizationId = randomUUID();
    await rows(
      tx,
      sql`
        insert into over_cap_authorization (
          authorization_id, project_id, operation_ref, cap_kind, amount_minor, issued_at
        ) values (
          ${authorizationId}, ${projectId}, ${operationRef}, ${capKind},
          ${amountMinor}, ${now.toISOString()}::timestamptz
        )
      `,
    );
    logger.info('money.over_cap_authorized', {
      projectId,
      operationRef,
      capKind,
      amountMinor,
      authorizationId,
    });
    return { authorizationId };
  });
}

/* -------------------------------------------------------------------------- *
 * Reservation window (BR2.10, BR2.5)
 * -------------------------------------------------------------------------- */

export function computeWindowSeconds(capability: string, maxAttempts: number): number {
  const timeout = CAPABILITY_TIMEOUT_SECONDS[capability];
  if (timeout === undefined) {
    throw new LedgerError('UNKNOWN_CAPABILITY', `Unknown capability: ${capability}`);
  }
  return timeout * (maxAttempts + 1) + 300;
}
