/**
 * The Ledger — the single money gate (C5, BR2.3–BR2.11).
 *
 * Every money move is one Postgres transaction against the real tables. The
 * reserve claim is written before any cap arithmetic, the two cap rows move
 * under a parenthesised conditional update (and are rolled back to a savepoint
 * when the standard attempt fails before an over-cap authorization is tried),
 * and settle locks the reservation with `FOR UPDATE` before it writes the
 * immutable Settlement.
 *
 * The exact algorithms are in nfr-design/reliability-design.md; this module is
 * their executable form.
 */

import { sql, type SQL } from 'drizzle-orm';

import { appendAudit } from '../audit/writer';
import { asProjectId, scope } from '../db/tenancy';
import type { Db, Tx } from '../db/client';
import type { Capability, CapScope, OverCapKind } from '../db/u2-schema';

type Handle = Db | Tx;

export const DEFAULT_PORTFOLIO_LIMIT_MINOR = 50_000; // ₹500
export const DEFAULT_DAILY_LIMIT_MINOR = 1_000; // ₹10
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const OVER_CAP_AUTHORIZATION_TTL_MS = 15 * 60 * 1000;

export function istDayKey(at: Date): string {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

/* -------------------------------------------------------------------------- *
 * Refusals.
 * -------------------------------------------------------------------------- */

export type MoneyErrorCode =
  | 'CAP_REACHED'
  | 'OVERAGE_UNACKNOWLEDGED'
  | 'MONEY_EXCEPTION_OPEN'
  | 'OVER_CAP_NOT_AUTHORIZED'
  | 'UNKNOWN_OPERATION'
  | 'PROJECT_MISMATCH'
  | 'UNKNOWN_EXCEPTION'
  | 'UNKNOWN_OVERAGE'
  | 'RELEASE_PROOF_REQUIRED'
  | 'ALREADY_SETTLED'
  | 'INVALID_INPUT';

export class MoneyError extends Error {
  readonly code: MoneyErrorCode;
  readonly retryable = false;
  readonly cap?: 'portfolio_lifetime' | 'project_daily';
  readonly remainingMinor?: number;
  readonly projectId?: string;
  readonly exceptionId?: string;

  constructor(
    code: MoneyErrorCode,
    details: {
      message?: string;
      cap?: 'portfolio_lifetime' | 'project_daily';
      remainingMinor?: number;
      projectId?: string;
      exceptionId?: string;
    } = {},
  ) {
    super(details.message ?? code);
    this.name = 'MoneyError';
    this.code = code;
    this.cap = details.cap;
    this.remainingMinor = details.remainingMinor;
    this.projectId = details.projectId;
    this.exceptionId = details.exceptionId;
  }
}

/* -------------------------------------------------------------------------- *
 * Public shapes.
 * -------------------------------------------------------------------------- */

export type LedgerOptions = { now?: () => Date };

export type ReservationState = 'open' | 'settled' | 'released';

export type Reservation = {
  reservationId: string;
  projectId: string;
  operationRef: string;
  reservedMinor: number;
  expiresAt: string;
  expiredAt: string | null;
  settledAt: string | null;
  releasedAt: string | null;
  state: ReservationState;
  drawnPortfolioRow: string | null;
  drawnProjectDay: string | null;
  estimateId: string | null;
};

export type SettlementResult = {
  settlementId: string;
  reservationId: string;
  projectId: string;
  operationRef: string;
  settledMinor: number;
  overageMinor: number;
  hardLimitBreached: boolean;
  lateSettlement: boolean;
  correctsRelease: boolean;
  providerRef: string;
  settledAt: string;
};

export type CapView = {
  portfolio: { limitMinor: number; spentMinor: number; reservedMinor: number };
  projectDaily: { limitMinor: number; spentMinor: number; reservedMinor: number };
  asOf: string;
};

export type CapRow = {
  capRowId: string;
  scope: CapScope;
  projectId: string | null;
  day: string | null;
  limitMinor: number;
  spentMinor: number;
  reservedMinor: number;
};

export type MoneyExceptionRecord = {
  exceptionId: string;
  projectId: string;
  operationRef: string;
  openedAt: string;
  resolvedAt: string | null;
  ownerNote: string | null;
  holdId?: string;
  heldMinor?: number;
  drawnPortfolioRow?: string;
  drawnProjectDay?: string;
};

export type OverageRecord = {
  overageId: string;
  projectId: string;
  reservationId: string;
  deltaMinor: number;
  hardLimitBreached: boolean;
  openedAt: string;
  acknowledgedAt: string | null;
};

export type OverCapAuthorization = {
  authorizationId: string;
  projectId: string;
  operationRef: string;
  capKind: OverCapKind;
  amountMinor: number;
  issuedAt: string;
  expiresAt: string | null;
  consumedAt: string | null;
};

export type ReleaseProof =
  | { kind: 'pre_send_failure'; detail: string }
  | { kind: 'provider_confirmation'; reference: string };

export { computeWindowSeconds } from '../provider/capability';

export type ReserveOptions = LedgerOptions & {
  capability?: Capability;
  ceilingMinor?: number;
  /** An explicit authorization id, used to prove a mismatched tuple is refused. */
  authorizationId?: string;
  /**
   * Additive U8 confirmed-operation bridge: the over-cap authorization is bound
   * to the confirmed logical operationRef while a provider call inside that
   * operation reserves under its own derived operationRef (`<base>:...`). Only
   * derived refs for that exact base and the same project may draw against the
   * one authorization; cumulative cap checks still bound total overage.
   */
  authorizedOperationRef?: string;
  /** `reserveOverCap` semantics: with no valid authorization, OVER_CAP_NOT_AUTHORIZED. */
  requireAuthorization?: boolean;
};

/* -------------------------------------------------------------------------- *
 * Row shapes and helpers.
 * -------------------------------------------------------------------------- */

type ReservationDbRow = {
  reservation_id: string;
  project_id: string;
  operation_ref: string;
  estimate_id: string | null;
  reserved_minor: number | null;
  drawn_portfolio_row: string | null;
  drawn_project_day: string | null;
  expires_at: Date | string;
  expired_at: Date | string | null;
  settled_at: Date | string | null;
  released_at: Date | string | null;
};

type SettlementDbRow = {
  settlement_id: string;
  reservation_id: string;
  operation_ref: string;
  project_id: string;
  actual_minor: number;
  overage_minor: number;
  hard_limit_breached: boolean;
  late_settlement: boolean;
  corrects_release: boolean;
  provider_ref: string;
  settled_at: Date | string;
};

type CapStateDbRow = {
  cap_row_id: string;
  scope: CapScope;
  project_id: string | null;
  day: string | null;
  limit_minor: number;
  spent_minor: number;
  reserved_minor: number;
};

type OverCapDbRow = {
  authorization_id: string;
  project_id: string;
  operation_ref: string;
  cap_kind: OverCapKind;
  amount_minor: number;
  issued_at: Date | string;
  expires_at: Date | string | null;
  consumed_at: Date | string | null;
};

type ExceptionDbRow = {
  exception_id: string;
  project_id: string;
  operation_ref: string;
  opened_at: Date | string;
  resolved_at: Date | string | null;
  owner_note: string | null;
};

type HoldDbRow = {
  hold_id: string;
  exception_id: string;
  project_id: string;
  held_minor: number;
  drawn_portfolio_row: string;
  drawn_project_day: string;
  opened_at: Date | string;
  released_at: Date | string | null;
};

type OverageDbRow = {
  overage_id: string;
  project_id: string;
  reservation_id: string;
  delta_minor: number;
  hard_limit_breached: boolean;
  opened_at: Date | string;
  acknowledged_at: Date | string | null;
};

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return asDate(value).toISOString();
}

async function queryRows<T>(handle: Handle, statement: SQL): Promise<T[]> {
  const result = (await handle.execute(statement)) as unknown;
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown[] }).rows;
  return (rows ?? []) as T[];
}

function mapReservation(row: ReservationDbRow): Reservation {
  const settledAt = iso(row.settled_at);
  const releasedAt = iso(row.released_at);
  // A settled-after-release correction is settled first: it has a Settlement.
  const state: ReservationState =
    settledAt !== null ? 'settled' : releasedAt !== null ? 'released' : 'open';
  return {
    reservationId: row.reservation_id,
    projectId: row.project_id,
    operationRef: row.operation_ref,
    reservedMinor: row.reserved_minor ?? 0,
    expiresAt: asDate(row.expires_at).toISOString(),
    expiredAt: iso(row.expired_at),
    settledAt,
    releasedAt,
    state,
    drawnPortfolioRow: row.drawn_portfolio_row,
    drawnProjectDay: row.drawn_project_day,
    estimateId: row.estimate_id,
  };
}

function mapSettlement(row: SettlementDbRow): SettlementResult {
  return {
    settlementId: row.settlement_id,
    reservationId: row.reservation_id,
    projectId: row.project_id,
    operationRef: row.operation_ref,
    settledMinor: row.actual_minor,
    overageMinor: row.overage_minor,
    hardLimitBreached: row.hard_limit_breached,
    lateSettlement: row.late_settlement,
    correctsRelease: row.corrects_release,
    providerRef: row.provider_ref,
    settledAt: asDate(row.settled_at).toISOString(),
  };
}

function mapCapRow(row: CapStateDbRow): CapRow {
  return {
    capRowId: row.cap_row_id,
    scope: row.scope,
    projectId: row.project_id,
    day: row.day,
    limitMinor: row.limit_minor,
    spentMinor: row.spent_minor,
    reservedMinor: row.reserved_minor,
  };
}

function mapException(row: ExceptionDbRow, hold?: HoldDbRow): MoneyExceptionRecord {
  return {
    exceptionId: row.exception_id,
    projectId: row.project_id,
    operationRef: row.operation_ref,
    openedAt: asDate(row.opened_at).toISOString(),
    resolvedAt: iso(row.resolved_at),
    ownerNote: row.owner_note,
    ...(hold
      ? {
          holdId: hold.hold_id,
          heldMinor: hold.held_minor,
          drawnPortfolioRow: hold.drawn_portfolio_row,
          drawnProjectDay: hold.drawn_project_day,
        }
      : {}),
  };
}

function mapAuthorization(row: OverCapDbRow): OverCapAuthorization {
  return {
    authorizationId: row.authorization_id,
    projectId: row.project_id,
    operationRef: row.operation_ref,
    capKind: row.cap_kind,
    amountMinor: row.amount_minor,
    issuedAt: asDate(row.issued_at).toISOString(),
    expiresAt: iso(row.expires_at ?? null),
    consumedAt: iso(row.consumed_at),
  };
}

function validateNonNegativeInteger(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new MoneyError('INVALID_INPUT', { message: `${field} must be a non-negative integer in paise` });
  }
}

function validateText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new MoneyError('INVALID_INPUT', { message: `${field} is required` });
  }
  return value.trim();
}

function parseExpiresAt(value: Date | string): Date {
  const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new MoneyError('INVALID_INPUT', { message: 'expiresAt must be a valid instant' });
  }
  return parsed;
}

async function requireNoProjectGuards(handle: Handle, projectId: string): Promise<void> {
  const exceptions = await queryRows<{ exception_id: string }>(
    handle,
    sql`SELECT exception_id FROM money_exception
        WHERE project_id = ${projectId} AND resolved_at IS NULL
        ORDER BY opened_at, exception_id
        LIMIT 1`,
  );
  if (exceptions[0]) {
    throw new MoneyError('MONEY_EXCEPTION_OPEN', {
      projectId,
      exceptionId: exceptions[0].exception_id,
    });
  }
  const overages = await queryRows<{ overage_id: string }>(
    handle,
    sql`SELECT overage_id FROM overage
        WHERE project_id = ${projectId} AND acknowledged_at IS NULL
        ORDER BY opened_at, overage_id
        LIMIT 1`,
  );
  if (overages[0]) {
    throw new MoneyError('OVERAGE_UNACKNOWLEDGED', { projectId });
  }
}

function capFailure(
  portfolio: CapStateDbRow | undefined,
  projectDay: CapStateDbRow | undefined,
  estimateMinor: number,
  auth?: { scope: string; amountMinor: number },
): MoneyError {
  const portfolioAllowed =
    (portfolio?.limit_minor ?? 0) + (auth?.scope === 'portfolio' ? auth.amountMinor : 0);
  const projectAllowed =
    (projectDay?.limit_minor ?? 0) + (auth?.scope === 'project' ? auth.amountMinor : 0);
  const portfolioUsed = (portfolio?.spent_minor ?? 0) + (portfolio?.reserved_minor ?? 0);
  const projectUsed = (projectDay?.spent_minor ?? 0) + (projectDay?.reserved_minor ?? 0);
  const portfolioFails = !portfolio || portfolioUsed + estimateMinor > portfolioAllowed;
  const projectFails = !projectDay || projectUsed + estimateMinor > projectAllowed;

  const choosePortfolio = portfolioFails || !projectFails;
  const used = choosePortfolio ? portfolioUsed : projectUsed;
  const limit = choosePortfolio ? (portfolio?.limit_minor ?? 0) : (projectDay?.limit_minor ?? 0);
  return new MoneyError('CAP_REACHED', {
    cap: choosePortfolio ? 'portfolio_lifetime' : 'project_daily',
    remainingMinor: Math.max(0, limit - used),
  });
}

async function fetchCapsByRowIds(
  handle: Handle,
  portfolioRowId: string | null,
  projectDayRowId: string | null,
): Promise<{ portfolio?: CapStateDbRow; projectDay?: CapStateDbRow }> {
  if (!portfolioRowId || !projectDayRowId) return {};
  const rows = await queryRows<CapStateDbRow>(
    handle,
    sql`SELECT * FROM cap_state
        WHERE cap_row_id IN (${portfolioRowId}, ${projectDayRowId})`,
  );
  return {
    portfolio: rows.find((row) => row.cap_row_id === portfolioRowId),
    projectDay: rows.find((row) => row.cap_row_id === projectDayRowId),
  };
}

/* -------------------------------------------------------------------------- *
 * reserve / reserveOverCap.
 * -------------------------------------------------------------------------- */

export async function reserve(
  db: Db,
  rawProjectId: string,
  estimateMinor: number,
  operationRef: string,
  expiresAtInput: Date | string,
  options: ReserveOptions = {},
): Promise<Reservation> {
  const projectId = scope(rawProjectId).projectId;
  validateNonNegativeInteger(estimateMinor, 'estimateMinor');
  const operationRefClean = validateText(operationRef, 'operationRef');
  const expiresAt = parseExpiresAt(expiresAtInput);
  const capability: Capability = options.capability ?? 'reasoning';
  const ceilingMinor = options.ceilingMinor ?? estimateMinor;
  validateNonNegativeInteger(ceilingMinor, 'ceilingMinor');
  const now = options.now ?? (() => new Date());

  return db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const at = now();

    // 1. An existing reservation is answered first: an idempotent retry is not new work.
    const existingRows = await queryRows<ReservationDbRow>(
      handle,
      sql`SELECT * FROM reservation
          WHERE project_id = ${projectId} AND operation_ref = ${operationRefClean}
          FOR UPDATE`,
    );
    const existing = existingRows[0];
    if (existing) {
      if (existing.settled_at !== null || existing.released_at !== null) {
        return mapReservation(existing);
      }
      const existingExpiry = asDate(existing.expires_at);
      if (at.getTime() < existingExpiry.getTime()) {
        return mapReservation(existing);
      }

      // Renewal is new money: the refusal guards run before it can proceed.
      await requireNoProjectGuards(handle, projectId);

      if (existing.expired_at === null) {
        // Hold is still on the two recorded rows: just extend the window.
        const updated = await queryRows<ReservationDbRow>(
          handle,
          sql`UPDATE reservation SET expires_at = ${expiresAt}
              WHERE reservation_id = ${existing.reservation_id}
              RETURNING *`,
        );
        const row = updated[0];
        if (!row) throw new Error('reservation renewal returned no row');
        return mapReservation(row);
      }

      // Expired and swept: re-apply the RECORDED reservedMinor, never a new estimate.
      const recorded = existing.reserved_minor ?? 0;
      const before = await fetchCapsByRowIds(
        handle,
        existing.drawn_portfolio_row,
        existing.drawn_project_day,
      );
      const applied = await queryRows<{ cap_row_id: string }>(
        handle,
        sql`UPDATE cap_state
            SET reserved_minor = reserved_minor + ${recorded}
            WHERE cap_row_id IN (${existing.drawn_portfolio_row}, ${existing.drawn_project_day})
              AND spent_minor + reserved_minor + ${recorded} <= limit_minor
            RETURNING cap_row_id`,
      );
      if (applied.length !== 2) {
        // Throw so the transaction rolls back any single-row increment.
        throw capFailure(before.portfolio, before.projectDay, recorded);
      }
      const updated = await queryRows<ReservationDbRow>(
        handle,
        sql`UPDATE reservation
            SET expires_at = ${expiresAt}, expired_at = NULL
            WHERE reservation_id = ${existing.reservation_id}
            RETURNING *`,
      );
      const row = updated[0];
      if (!row) throw new Error('reservation renewal returned no row');
      return mapReservation(row);
    }

    // 2. New work: refusal guards, then claim the operationRef BEFORE cap arithmetic.
    await requireNoProjectGuards(handle, projectId);

    const claimed = await queryRows<ReservationDbRow>(
      handle,
      sql`INSERT INTO reservation (project_id, operation_ref, expires_at)
          VALUES (${projectId}, ${operationRefClean}, ${expiresAt})
          ON CONFLICT (project_id, operation_ref) DO NOTHING
          RETURNING *`,
    );
    if (claimed.length === 0) {
      // A concurrent claim won: answer with the row it owns.
      const winner = await queryRows<ReservationDbRow>(
        handle,
        sql`SELECT * FROM reservation
            WHERE project_id = ${projectId} AND operation_ref = ${operationRefClean}
            FOR UPDATE`,
      );
      if (!winner[0]) throw new Error('reservation conflict left no row');
      return mapReservation(winner[0]);
    }

    const today = istDayKey(at);

    // 3. Both cap rows must exist before the conditional update. Upserts first.
    await tx.execute(
      sql`INSERT INTO cap_state (scope, project_id, day, limit_minor)
          VALUES ('portfolio', NULL, NULL, ${DEFAULT_PORTFOLIO_LIMIT_MINOR})
          ON CONFLICT DO NOTHING`,
    );
    await tx.execute(
      sql`INSERT INTO cap_state (scope, project_id, day, limit_minor)
          VALUES ('project', ${projectId}, ${today}, ${DEFAULT_DAILY_LIMIT_MINOR})
          ON CONFLICT DO NOTHING`,
    );

    const capRows = await queryRows<CapStateDbRow>(
      handle,
      sql`SELECT * FROM cap_state
          WHERE scope = 'portfolio'
             OR (scope = 'project' AND project_id = ${projectId} AND day = ${today})`,
    );
    const portfolioRow = capRows.find((row) => row.scope === 'portfolio');
    const projectDayRow = capRows.find((row) => row.scope === 'project');
    if (!portfolioRow || !projectDayRow) {
      throw new Error('cap rows are missing after their upserts');
    }

    const estimateRows = await queryRows<{ estimate_id: string }>(
      handle,
      sql`INSERT INTO cost_estimate (project_id, capability, estimate_minor, ceiling_minor)
          VALUES (${projectId}, ${capability}, ${estimateMinor}, ${ceilingMinor})
          RETURNING estimate_id`,
    );
    const estimateId = estimateRows[0]?.estimate_id;
    if (!estimateId) throw new Error('cost estimate insert returned no row');

    // Reserve up to both limits atomically. The parentheses are load-bearing:
    // SQL binds AND tighter than OR, and without them the portfolio cap would
    // never be enforced.
    await tx.execute(sql`SAVEPOINT before_caps`);
    const updatedCaps = await queryRows<{ cap_row_id: string; scope: CapScope }>(
      handle,
      sql`UPDATE cap_state
          SET reserved_minor = reserved_minor + ${estimateMinor}
          WHERE ((scope = 'portfolio')
                 OR (scope = 'project' AND project_id = ${projectId} AND day = ${today}))
            AND spent_minor + reserved_minor + ${estimateMinor} <= limit_minor
          RETURNING cap_row_id, scope`,
    );

    if (updatedCaps.length === 2) {
      await tx.execute(sql`RELEASE SAVEPOINT before_caps`);
    } else {
      // Undo any single-row increment before the over-cap path starts clean.
      await tx.execute(sql`ROLLBACK TO SAVEPOINT before_caps`);

      let auth: OverCapDbRow | undefined;
      let authAlreadyConsumed = false;
      if (options.authorizationId !== undefined) {
        const expectedAuthRef = options.authorizedOperationRef ?? operationRefClean;
        const authRows = await queryRows<OverCapDbRow>(
          handle,
          sql`SELECT * FROM over_cap_authorization
              WHERE authorization_id = ${options.authorizationId}
              FOR UPDATE`,
        );
        auth = authRows[0];
        const expired =
          auth !== undefined &&
          auth.expires_at !== null &&
          auth.expires_at !== undefined &&
          asDate(auth.expires_at).getTime() <= at.getTime();
        const derivedCall =
          auth !== undefined &&
          options.authorizedOperationRef !== undefined &&
          options.authorizedOperationRef === auth.operation_ref &&
          operationRefClean.startsWith(`${options.authorizedOperationRef}:`);
        if (
          !auth ||
          expired ||
          auth.project_id !== projectId ||
          auth.operation_ref !== expectedAuthRef ||
          (auth.consumed_at !== null && !derivedCall)
        ) {
          throw new MoneyError('OVER_CAP_NOT_AUTHORIZED', { projectId });
        }
        authAlreadyConsumed = auth.consumed_at !== null;
      } else {
        const authRows = await queryRows<OverCapDbRow>(
          handle,
          sql`SELECT * FROM over_cap_authorization
              WHERE project_id = ${projectId}
                AND operation_ref = ${operationRefClean}
                AND consumed_at IS NULL
              FOR UPDATE`,
        );
        auth = authRows[0];
        if (auth && auth.expires_at !== null && auth.expires_at !== undefined &&
            asDate(auth.expires_at).getTime() <= at.getTime()) {
          auth = undefined;
        }
        if (!auth) {
          if (options.requireAuthorization) {
            throw new MoneyError('OVER_CAP_NOT_AUTHORIZED', { projectId });
          }
          throw capFailure(portfolioRow, projectDayRow, estimateMinor);
        }
        if (auth.project_id !== projectId || auth.operation_ref !== operationRefClean) {
          throw new MoneyError('OVER_CAP_NOT_AUTHORIZED', { projectId });
        }
      }

      const authScope = auth.cap_kind === 'portfolio_lifetime' ? 'portfolio' : 'project';
      const authUpdated = await queryRows<{ cap_row_id: string }>(
        handle,
        sql`UPDATE cap_state
            SET reserved_minor = reserved_minor + ${estimateMinor}
            WHERE cap_row_id IN (${portfolioRow.cap_row_id}, ${projectDayRow.cap_row_id})
              AND (
                spent_minor + reserved_minor + ${estimateMinor} <= limit_minor
                OR (scope = ${authScope}
                    AND spent_minor + reserved_minor + ${estimateMinor}
                        <= limit_minor + ${auth.amount_minor})
              )
            RETURNING cap_row_id`,
      );
      if (authUpdated.length !== 2) {
        throw capFailure(portfolioRow, projectDayRow, estimateMinor, {
          scope: authScope,
          amountMinor: auth.amount_minor,
        });
      }

      const consumed = authAlreadyConsumed
        ? []
        : await queryRows<{ authorization_id: string }>(
            handle,
            sql`UPDATE over_cap_authorization
                SET consumed_at = ${at}
                WHERE authorization_id = ${auth.authorization_id}
                  AND consumed_at IS NULL
                RETURNING authorization_id`,
          );
      if (!authAlreadyConsumed && consumed.length !== 1) {
        throw new MoneyError('OVER_CAP_NOT_AUTHORIZED', { projectId });
      }

      if (!authAlreadyConsumed) {
        await appendAudit(handle, {
          projectId,
          actor: 'owner',
          action: 'OVER_CAP_AUTHORIZED',
          subjectKind: 'operation',
          subjectId: auth.operation_ref,
          details: {
            authorizationId: auth.authorization_id,
            projectId,
            operationRef: auth.operation_ref,
            reservationOperationRef: operationRefClean,
            estimateMinor,
            capKind: auth.cap_kind,
            amountMinor: auth.amount_minor,
          },
          occurredAt: at,
        });
      }
    }

    const updatedRows = await queryRows<ReservationDbRow>(
      handle,
      sql`UPDATE reservation
          SET drawn_portfolio_row = ${portfolioRow.cap_row_id},
              drawn_project_day = ${projectDayRow.cap_row_id},
              estimate_id = ${estimateId},
              reserved_minor = ${estimateMinor},
              expires_at = ${expiresAt},
              expired_at = NULL
          WHERE project_id = ${projectId} AND operation_ref = ${operationRefClean}
          RETURNING *`,
    );
    const finalRow = updatedRows[0];
    if (!finalRow) throw new Error('reservation completion returned no row');
    return mapReservation(finalRow);
  });
}

/** C5's reserveOverCap: the same transaction, but no valid authorization is OVER_CAP_NOT_AUTHORIZED. */
export async function reserveOverCap(
  db: Db,
  projectId: string,
  estimateMinor: number,
  operationRef: string,
  expiresAt: Date | string,
  options: ReserveOptions = {},
): Promise<Reservation> {
  return reserve(db, projectId, estimateMinor, operationRef, expiresAt, {
    ...options,
    requireAuthorization: true,
  });
}

/* -------------------------------------------------------------------------- *
 * settle / settleRecord / resolveException.
 * -------------------------------------------------------------------------- */

export type SettleRecordInput = {
  reservationId: string;
  operationRef: string;
  projectId: string;
  actualMinor: number;
  overageMinor: number;
  hardLimitBreached: boolean;
  lateSettlement: boolean;
  correctsRelease: boolean;
  providerRef: string;
  settledAt: Date;
};

/** Writes the immutable Settlement row, returning null when one already exists. */
export async function settleRecord(
  handle: Handle,
  input: SettleRecordInput,
): Promise<SettlementDbRow | null> {
  const rows = await queryRows<SettlementDbRow>(
    handle,
    sql`INSERT INTO settlement (
          reservation_id, operation_ref, project_id, actual_minor, overage_minor,
          hard_limit_breached, late_settlement, corrects_release, provider_ref, settled_at
        ) VALUES (
          ${input.reservationId}, ${input.operationRef}, ${input.projectId},
          ${input.actualMinor}, ${input.overageMinor}, ${input.hardLimitBreached},
          ${input.lateSettlement}, ${input.correctsRelease}, ${input.providerRef},
          ${input.settledAt}
        )
        ON CONFLICT DO NOTHING
        RETURNING *`,
  );
  return rows[0] ?? null;
}

type SettleSelector = {
  reservationId?: string;
  projectId?: string;
  operationRef?: string;
};

async function runSettle(
  handle: Handle,
  selector: SettleSelector,
  actualMinor: number,
  providerRef: string,
  at: Date,
  ownerNote: string | null | undefined,
): Promise<SettlementResult> {
  let reservation: ReservationDbRow | undefined;

  if (selector.projectId !== undefined && selector.operationRef !== undefined) {
    const rows = await queryRows<ReservationDbRow>(
      handle,
      sql`SELECT * FROM reservation
          WHERE project_id = ${selector.projectId} AND operation_ref = ${selector.operationRef}
          FOR UPDATE`,
    );
    reservation = rows[0];
    if (!reservation) {
      throw new MoneyError('UNKNOWN_OPERATION', { projectId: selector.projectId });
    }
    if (selector.reservationId !== undefined && reservation.reservation_id !== selector.reservationId) {
      throw new MoneyError('PROJECT_MISMATCH', { projectId: selector.projectId });
    }
  } else if (selector.reservationId !== undefined) {
    const rows = await queryRows<ReservationDbRow>(
      handle,
      sql`SELECT * FROM reservation
          WHERE reservation_id = ${selector.reservationId}
          FOR UPDATE`,
    );
    reservation = rows[0];
    if (!reservation) throw new MoneyError('UNKNOWN_OPERATION');
    if (selector.projectId !== undefined && reservation.project_id !== selector.projectId) {
      throw new MoneyError('PROJECT_MISMATCH', { projectId: selector.projectId });
    }
    if (selector.operationRef !== undefined && reservation.operation_ref !== selector.operationRef) {
      throw new MoneyError('PROJECT_MISMATCH', { projectId: selector.projectId });
    }
  } else {
    throw new MoneyError('INVALID_INPUT', { message: 'settle needs a reservation or operation reference' });
  }

  // The settlement existence check is made while holding the reservation lock.
  const existingSettlements = await queryRows<SettlementDbRow>(
    handle,
    sql`SELECT * FROM settlement WHERE reservation_id = ${reservation.reservation_id} LIMIT 1`,
  );
  if (existingSettlements[0]) return mapSettlement(existingSettlements[0]);

  const reservedMinor = reservation.reserved_minor ?? 0;
  const lateSettlement = at.getTime() >= asDate(reservation.expires_at).getTime();
  const correctsRelease = reservation.released_at !== null;
  const overageMinor = Math.max(0, actualMinor - reservedMinor);
  const hardLimitBreached = actualMinor * 2 > reservedMinor * 3;

  await handle.execute(sql`SAVEPOINT settle_write`);

  // The reservation's own hold is still on the rows unless expiry or release
  // already returned it.
  if (reservation.expired_at === null && reservation.released_at === null) {
    const returned = await queryRows<{ cap_row_id: string }>(
      handle,
      sql`UPDATE cap_state
          SET reserved_minor = reserved_minor - ${reservedMinor}
          WHERE cap_row_id IN (${reservation.drawn_portfolio_row}, ${reservation.drawn_project_day})
          RETURNING cap_row_id`,
    );
    if (returned.length !== 2) {
      throw new Error('settle could not address both drawn cap rows');
    }
  }

  const spent = await queryRows<{ cap_row_id: string }>(
    handle,
    sql`UPDATE cap_state
        SET spent_minor = spent_minor + ${actualMinor}
        WHERE cap_row_id IN (${reservation.drawn_portfolio_row}, ${reservation.drawn_project_day})
        RETURNING cap_row_id`,
  );
  if (spent.length !== 2) {
    throw new Error('settle could not address both drawn cap rows');
  }

  const inserted = await settleRecord(handle, {
    reservationId: reservation.reservation_id,
    operationRef: reservation.operation_ref,
    projectId: reservation.project_id,
    actualMinor,
    overageMinor,
    hardLimitBreached,
    lateSettlement,
    correctsRelease,
    providerRef,
    settledAt: at,
  });

  if (!inserted) {
    // A racing settle committed first: undo our cap update and return its row.
    await handle.execute(sql`ROLLBACK TO SAVEPOINT settle_write`);
    const winner = await queryRows<SettlementDbRow>(
      handle,
      sql`SELECT * FROM settlement WHERE reservation_id = ${reservation.reservation_id} LIMIT 1`,
    );
    if (!winner[0]) throw new Error('settlement conflict left no row');
    return mapSettlement(winner[0]);
  }
  await handle.execute(sql`RELEASE SAVEPOINT settle_write`);

  await handle.execute(
    sql`UPDATE reservation SET settled_at = ${at} WHERE reservation_id = ${reservation.reservation_id}`,
  );
  await handle.execute(
    sql`UPDATE operation SET state = 'settled'
        WHERE project_id = ${reservation.project_id} AND operation_ref = ${reservation.operation_ref}`,
  );

  // Settle and exception resolution converge here, in the same transaction.
  const openExceptions = await queryRows<ExceptionDbRow>(
    handle,
    sql`SELECT * FROM money_exception
        WHERE project_id = ${reservation.project_id}
          AND operation_ref = ${reservation.operation_ref}
          AND resolved_at IS NULL
        FOR UPDATE`,
  );
  const exception = openExceptions[0];
  if (exception) {
    if (ownerNote !== undefined && ownerNote !== null) {
      await handle.execute(
        sql`UPDATE money_exception
            SET resolved_at = ${at}, owner_note = ${ownerNote}
            WHERE exception_id = ${exception.exception_id}`,
      );
    } else {
      await handle.execute(
        sql`UPDATE money_exception
            SET resolved_at = ${at}
            WHERE exception_id = ${exception.exception_id}`,
      );
    }

    const holds = await queryRows<HoldDbRow>(
      handle,
      sql`SELECT * FROM ops_hold
          WHERE exception_id = ${exception.exception_id} AND released_at IS NULL
          FOR UPDATE`,
    );
    const hold = holds[0];
    if (hold) {
      if (reservation.expired_at !== null || reservation.released_at !== null) {
        const released = await queryRows<{ cap_row_id: string }>(
          handle,
          sql`UPDATE cap_state
              SET reserved_minor = reserved_minor - ${hold.held_minor}
              WHERE cap_row_id IN (${hold.drawn_portfolio_row}, ${hold.drawn_project_day})
              RETURNING cap_row_id`,
        );
        if (released.length !== 2) {
          throw new Error('exceptional hold could not address both drawn cap rows');
        }
      }
      await handle.execute(
        sql`UPDATE ops_hold SET released_at = ${at}
            WHERE hold_id = ${hold.hold_id} AND released_at IS NULL`,
      );
    }
  }

  if (actualMinor > reservedMinor) {
    const overageRows = await queryRows<OverageDbRow>(
      handle,
      sql`INSERT INTO overage (project_id, reservation_id, delta_minor, hard_limit_breached, opened_at)
          VALUES (${reservation.project_id}, ${reservation.reservation_id}, ${overageMinor}, ${hardLimitBreached}, ${at})
          ON CONFLICT (reservation_id) DO NOTHING
          RETURNING *`,
    );
    if (overageRows[0]) {
      await appendAudit(handle, {
        projectId: asProjectId(reservation.project_id),
        actor: 'system',
        action: 'OVERAGE',
        subjectKind: 'reservation',
        subjectId: reservation.reservation_id,
        details: {
          reservationId: reservation.reservation_id,
          operationRef: reservation.operation_ref,
          deltaMinor: overageMinor,
          actualMinor,
          reservedMinor,
          providerRef,
        },
        occurredAt: at,
      });
      if (hardLimitBreached) {
        await appendAudit(handle, {
          projectId: asProjectId(reservation.project_id),
          actor: 'system',
          action: 'HARD_LIMIT_BREACH',
          subjectKind: 'reservation',
          subjectId: reservation.reservation_id,
          details: {
            reservationId: reservation.reservation_id,
            operationRef: reservation.operation_ref,
            deltaMinor: overageMinor,
            actualMinor,
            reservedMinor,
            providerRef,
          },
          occurredAt: at,
        });
      }
    }
  }

  return mapSettlement(inserted);
}

export async function settle(
  db: Db,
  reservationId: string,
  actualMinor: number,
  providerRef: string,
  options: LedgerOptions & { projectId?: string } = {},
): Promise<SettlementResult> {
  validateText(reservationId, 'reservationId');
  validateNonNegativeInteger(actualMinor, 'actualMinor');
  const providerRefClean = validateText(providerRef, 'providerRef');
  const now = options.now ?? (() => new Date());

  return db.transaction(async (tx) => {
    const at = now();
    return runSettle(
      tx as unknown as Handle,
      { reservationId, projectId: options.projectId },
      actualMinor,
      providerRefClean,
      at,
      null,
    );
  });
}

/** The same settle path addressed by the project-scoped operationRef (reliability design). */
export async function settleForOperation(
  db: Db,
  rawProjectId: string,
  operationRef: string,
  actualMinor: number,
  providerRef: string,
  options: LedgerOptions = {},
): Promise<SettlementResult> {
  const projectId = scope(rawProjectId).projectId;
  const operationRefClean = validateText(operationRef, 'operationRef');
  validateNonNegativeInteger(actualMinor, 'actualMinor');
  const providerRefClean = validateText(providerRef, 'providerRef');
  const now = options.now ?? (() => new Date());

  return db.transaction(async (tx) => {
    const at = now();
    return runSettle(
      tx as unknown as Handle,
      { projectId, operationRef: operationRefClean },
      actualMinor,
      providerRefClean,
      at,
      null,
    );
  });
}

export async function resolveException(
  db: Db,
  exceptionId: string,
  actualMinor: number,
  ownerNote: string,
  options: LedgerOptions = {},
): Promise<SettlementResult> {
  validateText(exceptionId, 'exceptionId');
  validateNonNegativeInteger(actualMinor, 'actualMinor');
  const note = typeof ownerNote === 'string' ? ownerNote : '';
  const now = options.now ?? (() => new Date());

  return db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const at = now();
    const exceptions = await queryRows<ExceptionDbRow>(
      handle,
      sql`SELECT * FROM money_exception WHERE exception_id = ${exceptionId}`,
    );
    const exception = exceptions[0];
    if (!exception) throw new MoneyError('UNKNOWN_EXCEPTION');

    // Lock order matches runSettle (settle): the reservation row first, then
    // the open money_exception row. Taking the same two rows in the same order
    // stops a concurrent resolveException and settle from deadlocking.
    await queryRows<ReservationDbRow>(
      handle,
      sql`SELECT * FROM reservation
          WHERE project_id = ${exception.project_id}
            AND operation_ref = ${exception.operation_ref}
          FOR UPDATE`,
    );
    await queryRows<ExceptionDbRow>(
      handle,
      sql`SELECT * FROM money_exception WHERE exception_id = ${exceptionId} FOR UPDATE`,
    );

    return runSettle(
      handle,
      { projectId: exception.project_id, operationRef: exception.operation_ref },
      actualMinor,
      `exception:${exception.exception_id}`,
      at,
      note,
    );
  });
}

/* -------------------------------------------------------------------------- *
 * release.
 * -------------------------------------------------------------------------- */

export async function release(
  db: Db,
  reservationId: string,
  reason: string,
  proof: ReleaseProof,
  options: LedgerOptions & { projectId?: string } = {},
): Promise<void> {
  validateText(reservationId, 'reservationId');
  const validProof =
    proof !== null &&
    typeof proof === 'object' &&
    ((proof.kind === 'pre_send_failure' &&
      typeof proof.detail === 'string' &&
      proof.detail.trim() !== '') ||
      (proof.kind === 'provider_confirmation' &&
        typeof proof.reference === 'string' &&
        proof.reference.trim() !== ''));
  if (!validProof) {
    throw new MoneyError('RELEASE_PROOF_REQUIRED', {
      projectId: options.projectId,
      message: 'A release needs proof: pre-send failure or provider-confirmed non-charge.',
    });
  }
  const now = options.now ?? (() => new Date());
  const reasonText = typeof reason === 'string' ? reason : '';

  await db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const at = now();
    const rows = await queryRows<ReservationDbRow>(
      handle,
      sql`SELECT * FROM reservation WHERE reservation_id = ${reservationId} FOR UPDATE`,
    );
    const reservation = rows[0];
    if (!reservation) throw new MoneyError('UNKNOWN_OPERATION');
    if (options.projectId !== undefined && reservation.project_id !== options.projectId) {
      throw new MoneyError('PROJECT_MISMATCH', { projectId: options.projectId });
    }
    if (reservation.settled_at !== null) {
      throw new MoneyError('ALREADY_SETTLED', { projectId: reservation.project_id });
    }
    // A reservation with an open money exception holds its OpsHold until settle
    // resolves it; release must not return the hold underneath the exception.
    const openExceptions = await queryRows<{ exception_id: string }>(
      handle,
      sql`SELECT exception_id FROM money_exception
          WHERE project_id = ${reservation.project_id}
            AND operation_ref = ${reservation.operation_ref}
            AND resolved_at IS NULL
          LIMIT 1`,
    );
    if (openExceptions[0]) {
      throw new MoneyError('MONEY_EXCEPTION_OPEN', {
        projectId: reservation.project_id,
        exceptionId: openExceptions[0].exception_id,
      });
    }
    if (reservation.released_at !== null) {
      // A second release is idempotent and changes nothing.
      return;
    }

    if (reservation.expired_at === null) {
      const reservedMinor = reservation.reserved_minor ?? 0;
      const returned = await queryRows<{ cap_row_id: string }>(
        handle,
        sql`UPDATE cap_state
            SET reserved_minor = reserved_minor - ${reservedMinor}
            WHERE cap_row_id IN (${reservation.drawn_portfolio_row}, ${reservation.drawn_project_day})
            RETURNING cap_row_id`,
      );
      if (returned.length !== 2) {
        throw new Error('release could not address both drawn cap rows');
      }
    }

    await handle.execute(
      sql`UPDATE reservation SET released_at = ${at}
          WHERE reservation_id = ${reservation.reservation_id} AND released_at IS NULL`,
    );
    await handle.execute(
      sql`UPDATE operation SET state = 'released'
          WHERE project_id = ${reservation.project_id}
            AND operation_ref = ${reservation.operation_ref}
            AND state = 'dispatched'`,
    );
    // `reason` is carried in memory/audit by the caller; the row keeps the
    // proof-bearing release timestamp. The proof is validated above so a
    // release can never be a bare assumption.
    void reasonText;
  });
}

/* -------------------------------------------------------------------------- *
 * Money exceptions and OpsHold.
 * -------------------------------------------------------------------------- */

export async function openException(
  db: Db,
  rawProjectId: string,
  operationRef: string,
  options: LedgerOptions = {},
): Promise<MoneyExceptionRecord> {
  const projectId = scope(rawProjectId).projectId;
  const operationRefClean = validateText(operationRef, 'operationRef');
  const now = options.now ?? (() => new Date());

  return db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const at = now();
    const rows = await queryRows<ReservationDbRow>(
      handle,
      sql`SELECT * FROM reservation
          WHERE project_id = ${projectId} AND operation_ref = ${operationRefClean}
          FOR UPDATE`,
    );
    const reservation = rows[0];
    if (!reservation) throw new MoneyError('UNKNOWN_OPERATION', { projectId });

    const already = await queryRows<ExceptionDbRow>(
      handle,
      sql`SELECT * FROM money_exception
          WHERE project_id = ${projectId}
            AND operation_ref = ${operationRefClean}
            AND resolved_at IS NULL
          LIMIT 1`,
    );
    if (already[0]) {
      const holds = await queryRows<HoldDbRow>(
        handle,
        sql`SELECT * FROM ops_hold WHERE exception_id = ${already[0].exception_id} LIMIT 1`,
      );
      return mapException(already[0], holds[0]);
    }

    if (reservation.settled_at !== null) {
      throw new MoneyError('ALREADY_SETTLED', { projectId });
    }
    const settledRows = await queryRows<{ settlement_id: string }>(
      handle,
      sql`SELECT settlement_id FROM settlement WHERE reservation_id = ${reservation.reservation_id} LIMIT 1`,
    );
    if (settledRows[0]) throw new MoneyError('ALREADY_SETTLED', { projectId });

    const inserted = await queryRows<ExceptionDbRow>(
      handle,
      sql`INSERT INTO money_exception (project_id, operation_ref, opened_at)
          VALUES (${projectId}, ${operationRefClean}, ${at})
          ON CONFLICT DO NOTHING
          RETURNING *`,
    );
    const exception = inserted[0];
    if (!exception) {
      // The partial unique index caught an idempotent concurrent open: return it.
      const existing = await queryRows<ExceptionDbRow>(
        handle,
        sql`SELECT * FROM money_exception
            WHERE project_id = ${projectId}
              AND operation_ref = ${operationRefClean}
              AND resolved_at IS NULL
            LIMIT 1`,
      );
      if (!existing[0]) throw new Error('exception open left no row');
      const holds = await queryRows<HoldDbRow>(
        handle,
        sql`SELECT * FROM ops_hold WHERE exception_id = ${existing[0].exception_id} LIMIT 1`,
      );
      return mapException(existing[0], holds[0]);
    }

    const heldMinor = reservation.reserved_minor ?? 0;

    // If the reservation still holds its own hold (open, or expired but not yet
    // swept), the OpsHold reclassifies it and adds nothing. If expiry or release
    // already returned the hold, re-apply it to the same two rows.
    if (reservation.expired_at !== null || reservation.released_at !== null) {
      const reapplied = await queryRows<{ cap_row_id: string }>(
        handle,
        sql`UPDATE cap_state
            SET reserved_minor = reserved_minor + ${heldMinor}
            WHERE cap_row_id IN (${reservation.drawn_portfolio_row}, ${reservation.drawn_project_day})
            RETURNING cap_row_id`,
      );
      if (reapplied.length !== 2) {
        throw new Error('ops hold could not address both drawn cap rows');
      }
    }

    const holds = await queryRows<HoldDbRow>(
      handle,
      sql`INSERT INTO ops_hold (
            exception_id, project_id, held_minor, drawn_portfolio_row,
            drawn_project_day, opened_at
          ) VALUES (
            ${exception.exception_id}, ${projectId}, ${heldMinor},
            ${reservation.drawn_portfolio_row}, ${reservation.drawn_project_day}, ${at}
          )
          RETURNING *`,
    );
    const hold = holds[0];
    if (!hold) throw new Error('ops hold insert returned no row');

    await handle.execute(
      sql`UPDATE operation SET state = 'exception'
          WHERE project_id = ${projectId}
            AND operation_ref = ${operationRefClean}
            AND state <> 'settled'`,
    );

    return mapException(exception, hold);
  });
}

/* -------------------------------------------------------------------------- *
 * acknowledgeOverage.
 * -------------------------------------------------------------------------- */

export async function acknowledgeOverage(
  db: Db,
  rawProjectId: string,
  reservationId: string,
  ownerNote: string,
  options: LedgerOptions = {},
): Promise<void> {
  const projectId = scope(rawProjectId).projectId;
  validateText(reservationId, 'reservationId');
  const now = options.now ?? (() => new Date());

  await db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const at = now();
    const updatedRows = await queryRows<OverageDbRow>(
      handle,
      sql`UPDATE overage
          SET acknowledged_at = ${at}
          WHERE project_id = ${projectId}
            AND reservation_id = ${reservationId}
            AND acknowledged_at IS NULL
          RETURNING *`,
    );
    if (!updatedRows[0]) {
      const existing = await queryRows<{ overage_id: string }>(
        handle,
        sql`SELECT overage_id FROM overage
            WHERE project_id = ${projectId} AND reservation_id = ${reservationId}
            LIMIT 1`,
      );
      if (existing[0]) return; // already acknowledged: idempotent
      throw new MoneyError('UNKNOWN_OVERAGE', { projectId });
    }
    const overage = updatedRows[0];
    await appendAudit(handle, {
      projectId,
      actor: 'owner',
      action: 'OVERAGE_ACKNOWLEDGED',
      subjectKind: 'overage',
      subjectId: overage.overage_id,
      details: {
        overageId: overage.overage_id,
        reservationId,
        deltaMinor: overage.delta_minor,
        ownerNote: typeof ownerNote === 'string' ? ownerNote : '',
      },
      occurredAt: at,
    });
  });
}

/* -------------------------------------------------------------------------- *
 * setCap / setPortfolioCap / readCaps.
 * -------------------------------------------------------------------------- */

export type SetCapInput =
  | { scope: 'portfolio'; limitMinor: number; note?: string }
  | {
      scope: 'project';
      projectId: string;
      day?: string;
      limitMinor: number;
      note?: string;
    };

export async function setCap(
  db: Db,
  input: SetCapInput,
  options: LedgerOptions = {},
): Promise<CapRow> {
  validateNonNegativeInteger(input.limitMinor, 'limitMinor');
  const now = options.now ?? (() => new Date());

  if (input.scope === 'portfolio') {
    const at = now();
    return db.transaction(async (tx) => {
      const handle = tx as unknown as Handle;
      const before = await queryRows<CapStateDbRow>(
        handle,
        sql`SELECT * FROM cap_state WHERE scope = 'portfolio' FOR UPDATE`,
      );
      const rows = await queryRows<CapStateDbRow>(
        handle,
        sql`INSERT INTO cap_state (scope, project_id, day, limit_minor)
            VALUES ('portfolio', NULL, NULL, ${input.limitMinor})
            ON CONFLICT (scope, project_id, day)
            DO UPDATE SET limit_minor = EXCLUDED.limit_minor
            RETURNING *`,
      );
      const row = rows[0];
      if (!row) throw new Error('portfolio cap upsert returned no row');
      await appendAudit(handle, {
        projectId: null,
        actor: 'owner',
        action: 'CAP_RAISED',
        subjectKind: 'cap_state',
        subjectId: row.cap_row_id,
        details: {
          scope: 'portfolio',
          previousLimitMinor: before[0]?.limit_minor ?? null,
          limitMinor: row.limit_minor,
          note: input.note ?? '',
        },
        occurredAt: at,
      });
      return mapCapRow(row);
    });
  }

  const projectId = scope(input.projectId).projectId;
  const at = now();
  const day = input.day ?? istDayKey(at);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new MoneyError('INVALID_INPUT', { message: 'day must be YYYY-MM-DD' });
  }
  return db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const before = await queryRows<CapStateDbRow>(
      handle,
      sql`SELECT * FROM cap_state
          WHERE scope = 'project' AND project_id = ${projectId} AND day = ${day}
          FOR UPDATE`,
    );
    const rows = await queryRows<CapStateDbRow>(
      handle,
      sql`INSERT INTO cap_state (scope, project_id, day, limit_minor)
          VALUES ('project', ${projectId}, ${day}, ${input.limitMinor})
          ON CONFLICT (scope, project_id, day)
          DO UPDATE SET limit_minor = EXCLUDED.limit_minor
          RETURNING *`,
    );
    const row = rows[0];
    if (!row) throw new Error('project cap upsert returned no row');
    await appendAudit(handle, {
      projectId,
      actor: 'owner',
      action: 'CAP_RAISED',
      subjectKind: 'cap_state',
      subjectId: row.cap_row_id,
      details: {
        scope: 'project',
        projectId,
        day,
        previousLimitMinor: before[0]?.limit_minor ?? null,
        limitMinor: row.limit_minor,
        note: input.note ?? '',
      },
      occurredAt: at,
    });
    return mapCapRow(row);
  });
}

export async function setPortfolioCap(
  db: Db,
  newLimitMinor: number,
  note: string,
  options: LedgerOptions = {},
): Promise<CapRow> {
  return setCap(db, { scope: 'portfolio', limitMinor: newLimitMinor, note }, options);
}

export async function readCaps(
  db: Db,
  rawProjectId: string,
  options: LedgerOptions = {},
): Promise<CapView> {
  const projectId = scope(rawProjectId).projectId;
  const now = options.now ?? (() => new Date());
  const at = now();
  const today = istDayKey(at);
  const rows = await queryRows<CapStateDbRow>(
    db,
    sql`SELECT * FROM cap_state
        WHERE scope = 'portfolio'
           OR (scope = 'project' AND project_id = ${projectId} AND day = ${today})`,
  );
  const portfolioRow = rows.find((row) => row.scope === 'portfolio');
  const projectRow = rows.find((row) => row.scope === 'project');
  return {
    portfolio: {
      limitMinor: portfolioRow?.limit_minor ?? DEFAULT_PORTFOLIO_LIMIT_MINOR,
      spentMinor: portfolioRow?.spent_minor ?? 0,
      reservedMinor: portfolioRow?.reserved_minor ?? 0,
    },
    projectDaily: {
      limitMinor: projectRow?.limit_minor ?? DEFAULT_DAILY_LIMIT_MINOR,
      spentMinor: projectRow?.spent_minor ?? 0,
      reservedMinor: projectRow?.reserved_minor ?? 0,
    },
    asOf: at.toISOString(),
  };
}

/* -------------------------------------------------------------------------- *
 * authorizeOverCap.
 * -------------------------------------------------------------------------- */

export type AuthorizeOverCapOptions = LedgerOptions & {
  capKind?: OverCapKind;
  note?: string;
};

export async function authorizeOverCap(
  db: Db,
  rawProjectId: string,
  operationRef: string,
  amountMinor: number,
  options: AuthorizeOverCapOptions = {},
): Promise<OverCapAuthorization> {
  const projectId = scope(rawProjectId).projectId;
  const operationRefClean = validateText(operationRef, 'operationRef');
  validateNonNegativeInteger(amountMinor, 'amountMinor');
  const capKind: OverCapKind = options.capKind ?? 'portfolio_lifetime';
  const now = options.now ?? (() => new Date());

  return db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const at = now();
    const expiresAt = new Date(at.getTime() + OVER_CAP_AUTHORIZATION_TTL_MS);
    const inserted = await queryRows<OverCapDbRow>(
      handle,
      sql`INSERT INTO over_cap_authorization (
            project_id, operation_ref, cap_kind, amount_minor, issued_at, expires_at
          ) VALUES (${projectId}, ${operationRefClean}, ${capKind}, ${amountMinor}, ${at}, ${expiresAt})
          ON CONFLICT (project_id, operation_ref) DO NOTHING
          RETURNING *`,
    );
    if (inserted[0]) return mapAuthorization(inserted[0]);

    const existing = await queryRows<OverCapDbRow>(
      handle,
      sql`SELECT * FROM over_cap_authorization
          WHERE project_id = ${projectId} AND operation_ref = ${operationRefClean}
          FOR UPDATE`,
    );
    if (!existing[0]) throw new Error('over-cap authorization conflict left no row');
    if (existing[0].consumed_at !== null) {
      throw new MoneyError('OVER_CAP_NOT_AUTHORIZED', { projectId });
    }
    return mapAuthorization(existing[0]);
  });
}

/* -------------------------------------------------------------------------- *
 * expire — the expiry sweep.
 * -------------------------------------------------------------------------- */

export async function expire(
  db: Db,
  at?: Date,
  options: LedgerOptions & { limit?: number } = {},
): Promise<number> {
  const sweepAt = at ?? (options.now ? options.now() : new Date());
  const limit = options.limit ?? 1_000;

  return db.transaction(async (tx) => {
    const handle = tx as unknown as Handle;
    const candidates = await queryRows<{ reservation_id: string }>(
      handle,
      sql`SELECT reservation_id FROM reservation
          WHERE expires_at <= ${sweepAt}
            AND expired_at IS NULL
            AND settled_at IS NULL
            AND released_at IS NULL
          ORDER BY expires_at
          LIMIT ${limit}`,
    );

    let expired = 0;
    for (const candidate of candidates) {
      const rows = await queryRows<ReservationDbRow>(
        handle,
        sql`SELECT * FROM reservation
            WHERE reservation_id = ${candidate.reservation_id}
            FOR UPDATE`,
      );
      const reservation = rows[0];
      if (!reservation) continue;
      // Re-check after taking the lock.
      if (
        reservation.expired_at !== null ||
        reservation.settled_at !== null ||
        reservation.released_at !== null
      ) {
        continue;
      }
      const openException = await queryRows<{ exception_id: string }>(
        handle,
        sql`SELECT exception_id FROM money_exception
            WHERE project_id = ${reservation.project_id}
              AND operation_ref = ${reservation.operation_ref}
              AND resolved_at IS NULL
            LIMIT 1`,
      );
      if (openException[0]) continue;

      const reservedMinor = reservation.reserved_minor ?? 0;
      const returned = await queryRows<{ cap_row_id: string }>(
        handle,
        sql`UPDATE cap_state
            SET reserved_minor = reserved_minor - ${reservedMinor}
            WHERE cap_row_id IN (${reservation.drawn_portfolio_row}, ${reservation.drawn_project_day})
            RETURNING cap_row_id`,
      );
      if (returned.length !== 2) {
        throw new Error('expiry could not address both drawn cap rows');
      }
      const marked = await queryRows<{ reservation_id: string }>(
        handle,
        sql`UPDATE reservation
            SET expired_at = ${sweepAt}
            WHERE reservation_id = ${reservation.reservation_id}
              AND expired_at IS NULL
            RETURNING reservation_id`,
      );
      if (marked.length === 1) expired += 1;
    }
    return expired;
  });
}

/* -------------------------------------------------------------------------- *
 * A function-style facade matching C5's object shape for callers that prefer it.
 * -------------------------------------------------------------------------- */

export function createLedger(db: Db, options: LedgerOptions = {}) {
  const now = options.now;
  return {
    reserve: (
      projectId: string,
      estimateMinor: number,
      operationRef: string,
      expiresAt: Date | string,
      extra: Omit<ReserveOptions, 'now'> = {},
    ) => reserve(db, projectId, estimateMinor, operationRef, expiresAt, { ...extra, ...(now ? { now } : {}) }),
    reserveOverCap: (
      projectId: string,
      estimateMinor: number,
      operationRef: string,
      expiresAt: Date | string,
      extra: Omit<ReserveOptions, 'now'> = {},
    ) =>
      reserveOverCap(db, projectId, estimateMinor, operationRef, expiresAt, {
        ...extra,
        ...(now ? { now } : {}),
      }),
    settle: (
      reservationId: string,
      actualMinor: number,
      providerRef: string,
      extra: Omit<LedgerOptions & { projectId?: string }, 'now'> = {},
    ) => settle(db, reservationId, actualMinor, providerRef, { ...extra, ...(now ? { now } : {}) }),
    settleForOperation: (
      projectId: string,
      operationRef: string,
      actualMinor: number,
      providerRef: string,
    ) => settleForOperation(db, projectId, operationRef, actualMinor, providerRef, now ? { now } : {}),
    release: (
      reservationId: string,
      reason: string,
      proof: ReleaseProof,
      extra: Omit<LedgerOptions & { projectId?: string }, 'now'> = {},
    ) => release(db, reservationId, reason, proof, { ...extra, ...(now ? { now } : {}) }),
    readCaps: (projectId: string) => readCaps(db, projectId, now ? { now } : {}),
    expire: (at?: Date, extra: { limit?: number } = {}) =>
      expire(db, at, { ...extra, ...(now ? { now } : {}) }),
    resolveException: (exceptionId: string, actualMinor: number, ownerNote: string) =>
      resolveException(db, exceptionId, actualMinor, ownerNote, now ? { now } : {}),
    acknowledgeOverage: (projectId: string, reservationId: string, ownerNote: string) =>
      acknowledgeOverage(db, projectId, reservationId, ownerNote, now ? { now } : {}),
    setCap: (input: SetCapInput) => setCap(db, input, now ? { now } : {}),
    setPortfolioCap: (newLimitMinor: number, note: string) =>
      setPortfolioCap(db, newLimitMinor, note, now ? { now } : {}),
    authorizeOverCap: (
      projectId: string,
      operationRef: string,
      amountMinor: number,
      extra: Omit<AuthorizeOverCapOptions, 'now'> = {},
    ) =>
      authorizeOverCap(db, projectId, operationRef, amountMinor, { ...extra, ...(now ? { now } : {}) }),
    openException: (projectId: string, operationRef: string) =>
      openException(db, projectId, operationRef, now ? { now } : {}),
    settleRecord,
  };
}
