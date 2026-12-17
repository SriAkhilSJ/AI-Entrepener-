import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';

import type { Db } from '../../src/db/client';
import { approveItem } from '../../src/foundation/content/reviewDesk';
import { authorizeRefund } from '../../src/foundation/content/reviewDesk';
import { retryRender } from '../../src/foundation/content/renderService';
import { getAuthorization } from '../../src/foundation/content/approvalGate';
import { projectRepo } from '../../src/foundation/project/repo';
import { refundContentHash } from '../../src/shared/contracts/v1';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { freshConsoleDb, seedContentItem, type ConsoleFixture } from './helpers';

let db: Db;
let fx: ConsoleFixture;
const spyOnFetch = () =>
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('live fetch forbidden'));
let fetchSpy: ReturnType<typeof spyOnFetch>;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await closeTestDb();
});

beforeEach(async () => {
  fx = await freshConsoleDb(db);
  fetchSpy = spyOnFetch();
});

async function count(table: string): Promise<number> {
  const res = await db.execute(sql.raw(`SELECT count(*)::int AS c FROM "${table}"`));
  return (res as unknown as { rows: Array<{ c: number }> }).rows[0]?.c ?? 0;
}

describe('U4 additive authorizeRefund', () => {
  it('submits, approves and mints a single-use refund Authorization bound to the exact amount and hash', async () => {
    const saleId = randomUUID();
    const result = await authorizeRefund(
      db,
      fx.ownerId,
      fx.projectId,
      { saleId, amountMinor: 14900, reason: 'fixture refund' },
      { now: () => NOW },
    );
    expect(result.saleId).toBe(saleId);
    expect(result.amountMinor).toBe(14900);
    expect(result.contentHash).toBe(refundContentHash(saleId, 14900));
    const auth = await getAuthorization(db, fx.projectId, result.authorizationId);
    expect(auth).toMatchObject({
      authorizationId: result.authorizationId,
      projectId: fx.projectId,
      approvalId: result.approvalId,
      action: 'refund',
      subjectId: saleId,
      amountMinor: 14900,
      version: 1,
      singleUse: true,
    });
    expect(auth?.contentHash).toBe(result.contentHash);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects invalid input and foreign owners without minting an Authorization', async () => {
    const before = await count('authorization');
    await expect(
      authorizeRefund(db, fx.ownerId, fx.projectId, { saleId: 'sale-1', amountMinor: 0 }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      authorizeRefund(db, fx.ownerId, fx.projectId, { saleId: '   ', amountMinor: 100 }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      authorizeRefund(db, fx.secondOwnerId, fx.projectId, { saleId: 'sale-1', amountMinor: 100 }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await count('authorization')).toBe(before);
  });

  it('mints no Authorization when the approval chain fails (paused project)', async () => {
    const repo = projectRepo(fx.ownerId, { db, now: () => NOW });
    await repo.setLifecycle(fx.projectId as never, 'Active', '');
    await repo.setLifecycle(fx.projectId as never, 'Paused', 'paused fixture');
    const before = await count('authorization');
    await expect(
      authorizeRefund(db, fx.ownerId, fx.projectId, { saleId: 'sale-paused', amountMinor: 500 }),
    ).rejects.toMatchObject({ code: 'PROJECT_PAUSED' });
    expect(await count('authorization')).toBe(before);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('U4 additive retryRender', () => {
  it('selects the local fallback renderer, starts a render job and makes no provider call', async () => {
    const seeded = await seedContentItem(db, fx.projectId, 'single_image');
    const result = await retryRender(
      db,
      fx.ownerId,
      fx.projectId,
      seeded.item.contentItemId,
      { now: () => NOW },
    );
    expect(result.renderId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.jobId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.renderJob.renderer).toBe('local');
    expect(result.renderJob.format).toBe('single_image');
    expect(result.job.kind).toBe('content_render');
    expect(result.job.payload).toMatchObject({
      renderId: result.renderId,
      contentItemId: seeded.item.contentItemId,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('enforces owner, project and content-item scope', async () => {
    const seeded = await seedContentItem(db, fx.projectId);
    await expect(
      retryRender(db, fx.secondOwnerId, fx.projectId, seeded.item.contentItemId, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      retryRender(db, fx.ownerId, fx.projectId, randomUUID(), { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const other = await seedContentItem(db, fx.secondProjectId);
    await expect(
      retryRender(db, fx.ownerId, fx.projectId, other.item.contentItemId, { now: () => NOW }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('refuses a confirmedOperation snapshot for another project or capability without starting a render', async () => {
    const seeded = await seedContentItem(db, fx.projectId);
    const bad = {
      projectId: fx.secondProjectId,
      operationRef: 'op-bad',
      kind: 'render' as const,
      capability: 'render' as const,
      provider: 'p',
      model: 'm',
      estimateMinor: 100,
      expectedBenefit: 'b',
      qualityEvaluation: { score: 0.9, basis: 'b', evaluatedAt: NOW.toISOString() },
    };
    const jobsBefore = await count('job');
    await expect(
      retryRender(db, fx.ownerId, fx.projectId, seeded.item.contentItemId, {
        now: () => NOW,
        confirmedOperation: bad,
      }),
    ).rejects.toMatchObject({ code: 'CONFIRMATION_STALE' });
    expect(await count('job')).toBe(jobsBefore);
  });

  it('accepts a matching render confirmedOperation snapshot', async () => {
    const seeded = await seedContentItem(db, fx.projectId);
    const snapshot = {
      projectId: fx.projectId,
      operationRef: 'op-render-ok',
      kind: 'render' as const,
      capability: 'render' as const,
      provider: 'p',
      model: 'm',
      estimateMinor: 100,
      expectedBenefit: 'Renders the selected content.',
      qualityEvaluation: { score: 0.9, basis: 'b', evaluatedAt: NOW.toISOString() },
    };
    const result = await retryRender(db, fx.ownerId, fx.projectId, seeded.item.contentItemId, {
      now: () => NOW,
      confirmedOperation: snapshot,
    });
    expect(result.renderJob.renderer).toBe('local');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

void approveItem;
