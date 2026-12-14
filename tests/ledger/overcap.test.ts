import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  MoneyError,
  authorizeOverCap,
  istDayKey,
  reserve,
  reserveOverCap,
  setCap,
  settle,
} from '../../src/foundation/ledger/ledger';
import { auditEntries } from '../../src/foundation/db/schema';
import { capStates, overCapAuthorizations } from '../../src/foundation/db/u2-schema';
import { MINUTE_MS, NOW, PROJECT_A, PROJECT_B, seedU2 } from '../fixtures/u2';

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

const at = (ms: number) => new Date(NOW.getTime() + ms);
const expiry = (ms: number) => new Date(NOW.getTime() + ms);

async function caps(projectId: string, day: string = istDayKey(NOW)) {
  const rows = await db.select().from(capStates);
  return {
    portfolio: rows.find((row) => row.scope === 'portfolio')!,
    projectDay: rows.find(
      (row) => row.scope === 'project' && row.projectId === projectId && row.day === day,
    ),
  };
}

async function prefillSpend(projectId: string, amountMinor: number, ref: string): Promise<void> {
  const r = await reserve(db, projectId, amountMinor, `prefill-${ref}`, expiry(10 * MINUTE_MS), {
    now: () => NOW,
  });
  await settle(db, r.reservationId, amountMinor, `prefill-ref-${ref}`, { now: () => at(MINUTE_MS) });
}

describe('over-cap authorization matrix', () => {
  it('single-use authorization is bound to one project operation and consumed once', async () => {
    await setCap(db, { scope: 'portfolio', limitMinor: 500, note: 'test' }, { now: () => NOW });
    await prefillSpend(PROJECT_A, 450, 'consume');
    const auth = await authorizeOverCap(db, PROJECT_A, 'op-consume', 60, {
      capKind: 'portfolio_lifetime',
      note: 'one operation',
      now: () => NOW,
    });
    expect(auth.consumedAt).toBeNull();

    const r = await reserve(db, PROJECT_A, 100, 'op-consume', expiry(10 * MINUTE_MS), {
      now: () => at(2 * MINUTE_MS),
    });
    expect(r.reservedMinor).toBe(100);

    const [authRow] = await db
      .select()
      .from(overCapAuthorizations)
      .where(eq(overCapAuthorizations.authorizationId, auth.authorizationId));
    expect(authRow?.consumedAt).not.toBeNull();

    const audits = await db.select().from(auditEntries);
    expect(audits.filter((row) => row.action === 'OVER_CAP_AUTHORIZED')).toHaveLength(1);

    await expect(
      reserveOverCap(db, PROJECT_A, 100, 'op-consume-other', expiry(10 * MINUTE_MS), {
        authorizationId: auth.authorizationId,
        now: () => at(3 * MINUTE_MS),
      }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });
  });

  it('portfolio-only overage succeeds with the day row moved exactly once', async () => {
    await setCap(db, { scope: 'portfolio', limitMinor: 500, note: 'test' }, { now: () => NOW });
    await prefillSpend(PROJECT_A, 450, 'portfolio-only');
    await authorizeOverCap(db, PROJECT_A, 'op-portfolio-only', 60, {
      capKind: 'portfolio_lifetime',
      now: () => NOW,
    });

    const r = await reserve(db, PROJECT_A, 100, 'op-portfolio-only', expiry(10 * MINUTE_MS), {
      now: () => at(2 * MINUTE_MS),
    });
    expect(r.reservedMinor).toBe(100);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(450);
    expect(portfolio.reservedMinor).toBe(100);
    expect(projectDay?.spentMinor).toBe(450);
    expect(projectDay?.reservedMinor).toBe(100);
  });

  it('daily-only overage succeeds with the portfolio row moved exactly once', async () => {
    await prefillSpend(PROJECT_A, 950, 'daily-only');
    await authorizeOverCap(db, PROJECT_A, 'op-daily-only', 100, {
      capKind: 'project_daily',
      now: () => NOW,
    });

    const r = await reserve(db, PROJECT_A, 100, 'op-daily-only', expiry(10 * MINUTE_MS), {
      now: () => at(2 * MINUTE_MS),
    });
    expect(r.reservedMinor).toBe(100);

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.spentMinor).toBe(950);
    expect(portfolio.reservedMinor).toBe(100);
    expect(projectDay?.spentMinor).toBe(950);
    expect(projectDay?.reservedMinor).toBe(100);
  });

  it('one authorization cannot cover both caps being exceeded', async () => {
    await prefillSpend(PROJECT_A, 450, 'both');
    await setCap(db, { scope: 'portfolio', limitMinor: 500, note: 'test' }, { now: () => NOW });
    await setCap(db, { scope: 'project', projectId: PROJECT_A, limitMinor: 420, note: 'test' }, { now: () => NOW });

    const authPortfolio = await authorizeOverCap(db, PROJECT_A, 'op-both-a', 60, {
      capKind: 'portfolio_lifetime',
      now: () => NOW,
    });
    await expect(
      reserve(db, PROJECT_A, 100, 'op-both-a', expiry(10 * MINUTE_MS), { now: () => at(2 * MINUTE_MS) }),
    ).rejects.toMatchObject({ code: 'CAP_REACHED' });

    const authDaily = await authorizeOverCap(db, PROJECT_A, 'op-both-b', 200, {
      capKind: 'project_daily',
      now: () => NOW,
    });
    await expect(
      reserve(db, PROJECT_A, 100, 'op-both-b', expiry(10 * MINUTE_MS), { now: () => at(3 * MINUTE_MS) }),
    ).rejects.toMatchObject({ code: 'CAP_REACHED' });

    const authRows = await db.select().from(overCapAuthorizations);
    for (const auth of authRows) {
      if (auth.authorizationId === authPortfolio.authorizationId || auth.authorizationId === authDaily.authorizationId) {
        expect(auth.consumedAt).toBeNull();
      }
    }
    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(0);
    expect(projectDay?.reservedMinor).toBe(0);
  });

  it('refuses when the excess exceeds the authorized amount', async () => {
    await setCap(db, { scope: 'portfolio', limitMinor: 500, note: 'test' }, { now: () => NOW });
    await prefillSpend(PROJECT_A, 450, 'excess');
    const auth = await authorizeOverCap(db, PROJECT_A, 'op-excess', 40, {
      capKind: 'portfolio_lifetime',
      now: () => NOW,
    });

    await expect(
      reserve(db, PROJECT_A, 100, 'op-excess', expiry(10 * MINUTE_MS), { now: () => at(2 * MINUTE_MS) }),
    ).rejects.toMatchObject({ code: 'CAP_REACHED', cap: 'portfolio_lifetime' });

    const [authRow] = await db
      .select()
      .from(overCapAuthorizations)
      .where(eq(overCapAuthorizations.authorizationId, auth.authorizationId));
    expect(authRow?.consumedAt).toBeNull();
    const { portfolio } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(0);
  });

  it('refuses an authorization presented for the wrong project or operationRef', async () => {
    await setCap(db, { scope: 'portfolio', limitMinor: 500, note: 'test' }, { now: () => NOW });
    await prefillSpend(PROJECT_A, 450, 'wrong-binding');
    const auth = await authorizeOverCap(db, PROJECT_A, 'op-right', 60, {
      capKind: 'portfolio_lifetime',
      now: () => NOW,
    });

    await expect(
      reserve(db, PROJECT_B, 100, 'op-right', expiry(10 * MINUTE_MS), {
        authorizationId: auth.authorizationId,
        now: () => at(2 * MINUTE_MS),
      }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });

    await expect(
      reserve(db, PROJECT_A, 100, 'op-wrong', expiry(10 * MINUTE_MS), {
        authorizationId: auth.authorizationId,
        now: () => at(3 * MINUTE_MS),
      }),
    ).rejects.toMatchObject({ code: 'OVER_CAP_NOT_AUTHORIZED' });

    const [authRow] = await db
      .select()
      .from(overCapAuthorizations)
      .where(eq(overCapAuthorizations.authorizationId, auth.authorizationId));
    expect(authRow?.consumedAt).toBeNull();
  });

  it('never lets an authorization bypass the other cap', async () => {
    // Daily cap exceeded; an authorization for the portfolio cap must not help.
    await prefillSpend(PROJECT_A, 950, 'bypass-daily');
    await authorizeOverCap(db, PROJECT_A, 'op-bypass-daily', 10_000, {
      capKind: 'portfolio_lifetime',
      now: () => NOW,
    });
    let refusal: unknown;
    try {
      await reserve(db, PROJECT_A, 100, 'op-bypass-daily', expiry(10 * MINUTE_MS), {
        now: () => at(2 * MINUTE_MS),
      });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(MoneyError);
    expect((refusal as MoneyError).code).toBe('CAP_REACHED');
    expect((refusal as MoneyError).cap).toBe('project_daily');

    // Portfolio cap exceeded; an authorization for the daily cap must not help.
    await setCap(db, { scope: 'portfolio', limitMinor: 500, note: 'test' }, { now: () => at(3 * MINUTE_MS) });
    await authorizeOverCap(db, PROJECT_A, 'op-bypass-portfolio', 10_000, {
      capKind: 'project_daily',
      now: () => at(3 * MINUTE_MS),
    });
    await expect(
      reserve(db, PROJECT_A, 100, 'op-bypass-portfolio', expiry(10 * MINUTE_MS), {
        now: () => at(4 * MINUTE_MS),
      }),
    ).rejects.toMatchObject({ code: 'CAP_REACHED', cap: 'portfolio_lifetime' });

    const { portfolio, projectDay } = await caps(PROJECT_A);
    expect(portfolio.reservedMinor).toBe(0);
    expect(projectDay?.reservedMinor).toBe(0);
  });
});
