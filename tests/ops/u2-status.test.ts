/**
 * `npm run ops -- status` — the u2-runtime cost lines (NFR10.4, observability-design).
 *
 * Caps print both the portfolio and project-day rows, an open money exception is
 * a visible red line, and recent provider calls carry their actual cost. The
 * report is read-only and never reads a secret value.
 */

import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  MINUTE_MS,
  NOW,
  PROJECT_A,
  resetU2,
  seedU2,
} from '../fixtures/u2';
import {
  openException,
  reserve,
  settleForOperation,
} from '../../src/foundation/ledger/ledger';
import { operations } from '../../src/foundation/db/u2-schema';
import { runStatus, statusReport } from '../../scripts/ops.mjs';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await seedU2(db);
});

function createQuery() {
  return {
    query: async (text: string) =>
      (await db.execute(sql.raw(text))) as unknown as { rows: Record<string, unknown>[] },
    close: async () => undefined,
  };
}

function collect() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, write: (line: string) => out.push(line), writeErr: (line: string) => err.push(line) };
}

describe('the u2-runtime cost lines in ops status', () => {
  it('prints caps, open money exceptions and provider calls with actual cost', async () => {
    const reservation = await reserve(
      db,
      PROJECT_A,
      100,
      'op-ops-settled',
      new Date(NOW.getTime() + 10 * MINUTE_MS),
      { capability: 'reasoning', now: () => NOW },
    );
    await db.insert(operations).values({
      projectId: PROJECT_A,
      operationRef: 'op-ops-settled',
      provider: 'stub-p1',
      model: 'stub-model-1',
      state: 'dispatched',
      dispatchedAt: NOW,
    });
    await settleForOperation(db, PROJECT_A, 'op-ops-settled', 100, 'usage-ops-settled', {
      now: () => NOW,
    });
    expect(reservation.reservedMinor).toBe(100);

    await reserve(db, PROJECT_A, 100, 'op-ops-exception', new Date(NOW.getTime() + 10 * MINUTE_MS), {
      now: () => new Date(NOW.getTime() + MINUTE_MS),
    });
    await openException(db, PROJECT_A, 'op-ops-exception', {
      now: () => new Date(NOW.getTime() + 2 * MINUTE_MS),
    });

    const sink = collect();
    const code = await runStatus({
      argv: ['status'],
      env: { DATABASE_URL: 'postgres://unused@localhost:5432/unused' },
      createQuery,
      write: sink.write,
      writeErr: sink.writeErr,
      now: NOW,
    });
    expect(code).toBe(0);
    expect(sink.err).toHaveLength(0);

    const text = sink.out.join('\n');
    expect(text).toContain('u2-runtime cost lines');
    expect(text).toContain('cap portfolio: limit 50000 spent 100 reserved 100');
    expect(text).toContain('!! open money exception');
    expect(text).toContain('op-ops-exception');
    expect(text).toContain('stub-p1/stub-model-1');
    expect(text).toContain('actual 100');

    const report = await statusReport({ query: createQuery().query, now: NOW });
    expect(report.costLines.openExceptions).toHaveLength(1);
    expect(report.costLines.providerCalls.some((call: { operationRef: string }) => call.operationRef === 'op-ops-settled')).toBe(true);
  });

  it('says none yet when the runtime has no rows', async () => {
    await resetU2(db);
    const report = await statusReport({ query: createQuery().query, now: NOW });
    expect(report.costLines.caps).toHaveLength(0);
    expect(report.costLines.openExceptions).toHaveLength(0);
    expect(report.costLines.providerCalls).toHaveLength(0);

    const sink = collect();
    const code = await runStatus({
      argv: ['status'],
      env: { DATABASE_URL: 'postgres://x' },
      createQuery,
      write: sink.write,
      writeErr: sink.writeErr,
      now: NOW,
    });
    expect(code).toBe(0);
    const text = sink.out.join('\n');
    expect(text).toContain('caps: none yet');
    expect(text).toContain('open money exceptions: none');
    expect(text).toContain('provider calls: none');
  });
});
