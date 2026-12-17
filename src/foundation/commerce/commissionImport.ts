/**
 * W5 — Commission report import (BR6.7, NFR29.6).
 * Validating in-repo CSV/row parser; malformed rows are rejected and flagged,
 * chunks of <= 500 rows per transaction, (projectId,rowRef) dedupe, estimate
 * rows never confirmed/no fact, confirmed rows enqueue deterministic outbox
 * facts in the same chunk transaction. No inline C7 call.
 */

import { randomUUID } from 'node:crypto';
import type { Db } from '../db/client';
import { transaction } from '../db/client';
import {
  commerceCommissionImports,
  commerceFactOutbox,
  type CommissionImportRow,
} from '../db/u6-schema';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { CommerceError } from './errors';
import { appendCommerceAudit, getOffer } from './repo';
import { commissionFactId } from './outbox';

export const COMMISSION_CHUNK_SIZE = 500;
export const COMMISSION_CSV_MAX_BYTES = 2 * 1024 * 1024;

export type CommissionServiceOptions = { now?: () => Date; logger?: Logger };

export type CommissionRowInput = {
  rowRef: string;
  status: 'estimate' | 'confirmed';
  amountMinor: number;
  currency: string;
  periodStart?: Date | null;
  periodEnd?: Date | null;
};

export type RejectedCommissionRow = { line: number; rowRef: string | null; reason: string };

export type CommissionImportResult = {
  importId: string;
  rowsAccepted: number;
  rowsRejected: number;
  confirmedCount: number;
  rejected: RejectedCommissionRow[];
};

function parseDateOrNull(value: string | undefined): Date | null {
  if (value === undefined || value.trim() === '') return null;
  const d = new Date(value.trim());
  if (Number.isNaN(d.getTime())) throw new Error('invalid date');
  return d;
}

/** Parses an owner CSV with header rowRef,status,amountMinor,currency[,periodStart,periodEnd]. */
export function parseCommissionCsv(csv: string): {
  rows: Array<{ line: number; raw: Record<string, string> }>;
  rejected: RejectedCommissionRow[];
} {
  if (typeof csv !== 'string') {
    throw new CommerceError('INVALID_INPUT', 'csv must be a string.', { field: 'csv' });
  }
  if (Buffer.byteLength(csv, 'utf8') > COMMISSION_CSV_MAX_BYTES) {
    throw new CommerceError('INVALID_INPUT', 'The commission report is too large.', { field: 'csv' });
  }
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  let headerIndex = 0;
  while (headerIndex < lines.length && (lines[headerIndex] ?? '').trim() === '') headerIndex += 1;
  if (headerIndex >= lines.length) return { rows: [], rejected: [] };
  const header = (lines[headerIndex] ?? '')
    .split(',')
    .map((cell) => cell.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  const columnIndex = (names: string[]): number => header.findIndex((h) => names.includes(h));
  const idxRef = columnIndex(['rowref', 'row', 'reference', 'id']);
  const idxStatus = columnIndex(['status']);
  const idxAmount = columnIndex(['amountminor', 'amount']);
  const idxCurrency = columnIndex(['currency']);
  const idxPeriodStart = columnIndex(['periodstart', 'from']);
  const idxPeriodEnd = columnIndex(['periodend', 'to']);
  const rows: Array<{ line: number; raw: Record<string, string> }> = [];
  const rejected: RejectedCommissionRow[] = [];
  if (idxRef < 0 || idxStatus < 0 || idxAmount < 0 || idxCurrency < 0) {
    rejected.push({ line: headerIndex + 1, rowRef: null, reason: 'missing header columns' });
    return { rows, rejected };
  }
  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    const line = (lines[i] ?? '').trim();
    if (line === '') continue;
    const cells = line.split(',').map((cell) => cell.trim());
    if (cells.every((cell) => cell === '')) continue;
    const raw: Record<string, string> = {
      rowRef: cells[idxRef] ?? '',
      status: cells[idxStatus] ?? '',
      amountMinor: cells[idxAmount] ?? '',
      currency: cells[idxCurrency] ?? '',
      periodStart: idxPeriodStart >= 0 ? (cells[idxPeriodStart] ?? '') : '',
      periodEnd: idxPeriodEnd >= 0 ? (cells[idxPeriodEnd] ?? '') : '',
    };
    rows.push({ line: i + 1, raw });
  }
  return { rows, rejected };
}

function validateRawRow(
  raw: Record<string, unknown>,
): { ok: true; row: CommissionRowInput } | { ok: false; reason: string } {
  const rowRef = typeof raw['rowRef'] === 'string' ? raw['rowRef'].trim() : '';
  if (rowRef === '') return { ok: false, reason: 'rowRef is required' };
  const status = raw['status'];
  if (status !== 'estimate' && status !== 'confirmed') {
    return { ok: false, reason: 'status must be estimate or confirmed' };
  }
  const amountRaw = raw['amountMinor'];
  const amount =
    typeof amountRaw === 'number'
      ? amountRaw
      : typeof amountRaw === 'string' && /^\d+$/.test(amountRaw.trim())
        ? Number(amountRaw.trim())
        : NaN;
  if (!Number.isInteger(amount) || amount < 0) {
    return { ok: false, reason: 'amountMinor must be a non-negative integer' };
  }
  const currency = typeof raw['currency'] === 'string' ? raw['currency'].trim() : '';
  if (currency === '') return { ok: false, reason: 'currency is required' };
  let periodStart: Date | null = null;
  let periodEnd: Date | null = null;
  try {
    periodStart =
      raw['periodStart'] instanceof Date
        ? (raw['periodStart'] as Date)
        : parseDateOrNull(typeof raw['periodStart'] === 'string' ? raw['periodStart'] : undefined);
    periodEnd =
      raw['periodEnd'] instanceof Date
        ? (raw['periodEnd'] as Date)
        : parseDateOrNull(typeof raw['periodEnd'] === 'string' ? raw['periodEnd'] : undefined);
  } catch {
    return { ok: false, reason: 'period dates must be valid' };
  }
  return { ok: true, row: { rowRef, status, amountMinor: amount, currency, periodStart, periodEnd } };
}

export async function importCommissions(
  db: Db,
  input: {
    projectId: string;
    offerId: string;
    source: 'program_report' | 'owner_csv';
    csv?: string;
    rows?: Array<Record<string, unknown>>;
  },
  options: CommissionServiceOptions = {},
): Promise<CommissionImportResult> {
  const now = options.now ?? (() => new Date());
  const logger = options.logger ?? sharedLogger;
  await getOffer(db, input.projectId, input.offerId);
  if (input.source !== 'program_report' && input.source !== 'owner_csv') {
    throw new CommerceError('INVALID_INPUT', 'Unknown commission source.', { field: 'source' });
  }
  const at = now();
  const accepted: CommissionRowInput[] = [];
  const rejected: RejectedCommissionRow[] = [];
  if (input.csv !== undefined) {
    const parsed = parseCommissionCsv(input.csv);
    rejected.push(...parsed.rejected);
    for (const entry of parsed.rows) {
      const result = validateRawRow(entry.raw);
      if (result.ok) accepted.push(result.row);
      else rejected.push({ line: entry.line, rowRef: entry.raw['rowRef'] || null, reason: result.reason });
    }
  }
  if (input.rows !== undefined) {
    if (!Array.isArray(input.rows)) {
      throw new CommerceError('INVALID_INPUT', 'rows must be an array.', { field: 'rows' });
    }
    input.rows.forEach((raw, index) => {
      const result = validateRawRow(raw);
      if (result.ok) accepted.push(result.row);
      else
        rejected.push({
          line: index + 1,
          rowRef: typeof raw['rowRef'] === 'string' ? raw['rowRef'] : null,
          reason: result.reason,
        });
    });
  }
  const importId = randomUUID();
  let rowsAccepted = 0;
  let confirmedCount = 0;
  for (let offset = 0; offset < accepted.length; offset += COMMISSION_CHUNK_SIZE) {
    const chunk = accepted.slice(offset, offset + COMMISSION_CHUNK_SIZE);
    await transaction(async (tx) => {
      const inserted = await tx
        .insert(commerceCommissionImports)
        .values(
          chunk.map((row) => ({
            projectId: input.projectId,
            offerId: input.offerId,
            source: input.source,
            status: row.status,
            amountMinor: row.amountMinor,
            currency: row.currency,
            periodStart: row.periodStart ?? null,
            periodEnd: row.periodEnd ?? null,
            rowRef: row.rowRef,
            importedAt: at,
          })),
        )
        .onConflictDoNothing({
          target: [commerceCommissionImports.projectId, commerceCommissionImports.rowRef],
        })
        .returning();
      rowsAccepted += inserted.length;
      const confirmedRows = inserted.filter((row: CommissionImportRow) => row.status === 'confirmed');
      confirmedCount += confirmedRows.length;
      if (confirmedRows.length > 0) {
        await tx
          .insert(commerceFactOutbox)
          .values(
            confirmedRows.map((row: CommissionImportRow) => ({
              factId: commissionFactId(input.projectId, row.rowRef),
              projectId: input.projectId,
              kind: 'sale',
              occurredAt: row.importedAt,
              payload: {
                importId: row.importId,
                offerId: row.offerId,
                rowRef: row.rowRef,
                source: row.source,
                amountMinor: row.amountMinor,
                revenueMinor: row.amountMinor,
                currency: row.currency,
                confirmedCommission: true,
              },
              state: 'Pending' as const,
              attempts: 0,
              nextAttemptAt: row.importedAt,
              createdAt: row.importedAt,
            })),
          )
          .onConflictDoNothing({ target: commerceFactOutbox.factId });
      }
    }, db);
  }
  await appendCommerceAudit(db, {
    projectId: input.projectId,
    actor: 'owner',
    action: 'commission.imported',
    reasonCode: null,
    subjectKind: 'commission_import',
    subjectId: importId,
    details: {
      importId,
      offerId: input.offerId,
      source: input.source,
      rowsAccepted,
      rowsRejected: rejected.length,
      confirmedCount,
    },
    occurredAt: at,
  });
  logger.info('shop.commission_import', {
    projectId: input.projectId,
    importId,
    source: input.source,
    rowsAccepted,
    rowsRejected: rejected.length,
    confirmedCount,
  });
  return {
    importId,
    rowsAccepted,
    rowsRejected: rejected.length,
    confirmedCount,
    rejected,
  };
}
