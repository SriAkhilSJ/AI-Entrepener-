/** Additive cross-unit accessors: U4 getApprovalForItem and U1 applyApprovedNicheChange. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { closeTestDb, openTestDb } from '../setup';
import { auditRows } from '../fixtures/u1';
import { projects } from '../../src/foundation/db/schema';
import { approvals, reviewItems } from '../../src/foundation/db/u4-schema';
import {
  approveItem,
  getApprovalForItem,
  submitReviewItem,
} from '../../src/foundation/content/reviewDesk';
import {
  applyApprovedNicheChange,
  InvalidProjectInput,
  ProjectNotFound,
} from '../../src/foundation/project/repo';
import {
  NICHE,
  NOW,
  OTHER_OWNER_ID,
  OWNER_ID,
  PROJECT_A,
  PROJECT_B,
  PROJECT_OTHER,
  seedLearning,
} from './helpers';
import { playbookEntries } from '../../src/db/schema';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await seedLearning(db);
});

async function createApprovedReviewItem(projectId = PROJECT_A) {
  const subjectId = randomUUID();
  const preview = {
    proposed: 'New offer',
    current: 'Current offer',
    scope: 'offer',
    evidence: { decisionId: randomUUID(), observed: 'Observed', expected: 'Expected' },
  };
  const item = await submitReviewItem(
    db,
    projectId,
    { kind: 'plan_change', subjectId, preview, version: 1 },
    { actor: 'owner', now: () => NOW },
  );
  return { item, preview, subjectId };
}

describe('U4 getApprovalForItem (additive)', () => {
  it('returns null while a review item is waiting, then the Active Approval after real approval', async () => {
    const { item } = await createApprovedReviewItem();
    expect(await getApprovalForItem(db, PROJECT_A, item.itemId)).toBeNull();

    const approval = await approveItem(
      db,
      OWNER_ID,
      PROJECT_A,
      item.itemId,
      item.version,
      item.contentHash,
      null,
      { actor: 'owner', now: () => NOW },
    );
    const resolved = await getApprovalForItem(db, PROJECT_A, item.itemId);
    expect(resolved).not.toBeNull();
    expect(resolved?.approvalId).toBe(approval.approvalId);
    expect(resolved?.itemId).toBe(item.itemId);
    expect(resolved?.version).toBe(item.version);
    expect(resolved?.contentHash).toBe(item.contentHash);
    expect(resolved?.state).toBe('Active');
  });

  it('returns null for Waiting, Invalidated, foreign, missing and non-uuid items without writing', async () => {
    const { item, preview, subjectId } = await createApprovedReviewItem();
    expect(await getApprovalForItem(db, PROJECT_A, item.itemId)).toBeNull();
    await approveItem(db, OWNER_ID, PROJECT_A, item.itemId, item.version, item.contentHash, null, {
      actor: 'owner',
      now: () => NOW,
    });
    const before = await db.select().from(approvals);
    const beforeReview = await db.select().from(reviewItems);

    // Re-submitting the same subject bumps the version and invalidates the Active approval.
    await submitReviewItem(
      db,
      PROJECT_A,
      { kind: 'plan_change', subjectId, preview, version: 2 },
      { actor: 'owner', now: () => NOW },
    );
    expect(await getApprovalForItem(db, PROJECT_A, item.itemId)).toBeNull();
    expect(await getApprovalForItem(db, PROJECT_A, 'not-a-uuid')).toBeNull();
    expect(await getApprovalForItem(db, PROJECT_A, randomUUID())).toBeNull();
    expect(await getApprovalForItem(db, PROJECT_B, item.itemId)).toBeNull();
    expect(await getApprovalForItem(db, PROJECT_OTHER, item.itemId)).toBeNull();

    // Read-only apart from the explicit U4 resubmission above: no new approval row.
    const after = await db.select().from(approvals);
    expect(after).toHaveLength(before.length);
    expect(after.every((row) => row.state === 'Invalidated')).toBe(true);
    expect(beforeReview.length).toBeGreaterThan(0);
  });
});

describe('U1 applyApprovedNicheChange (additive)', () => {
  const ids = () => ({
    planChangeId: randomUUID(),
    approvalId: randomUUID(),
    contentHash: 'hash-niche',
  });

  it('updates the niche once and appends project.niche_changed with the exact details', async () => {
    const input = { niche: '  New niche for the project  ', ...ids() };
    const result = await applyApprovedNicheChange(db, OWNER_ID, PROJECT_A, input, {
      now: () => NOW,
    });
    expect(result.projectId).toBe(PROJECT_A);
    expect(result.previousNiche).toBe(NICHE);
    expect(result.niche).toBe('New niche for the project');
    expect(result.changed).toBe(true);
    expect(result.changedAt).toBe(NOW.toISOString());

    const [row] = await db.select().from(projects).where(eq(projects.projectId, PROJECT_A));
    expect(row?.niche).toBe('New niche for the project');
    expect(row?.updatedAt.toISOString()).toBe(NOW.toISOString());

    const audits = (await auditRows(db, PROJECT_A)).filter(
      (entry) => entry.action === 'project.niche_changed',
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actor: 'owner',
      subjectKind: 'project',
      subjectId: PROJECT_A,
      details: {
        from: NICHE,
        to: 'New niche for the project',
        planChangeId: input.planChangeId,
        approvalId: input.approvalId,
        contentHash: input.contentHash,
      },
    });

    const [other] = await db.select().from(projects).where(eq(projects.projectId, PROJECT_B));
    expect(other?.niche).toBe(NICHE);
  });

  it('is idempotent for the same niche: changed false, no second update and no second audit', async () => {
    const first = await applyApprovedNicheChange(
      db,
      OWNER_ID,
      PROJECT_A,
      { niche: 'New niche', ...ids() },
      { now: () => new Date(NOW.getTime() + 60_000) },
    );
    expect(first.changed).toBe(true);
    const second = await applyApprovedNicheChange(
      db,
      OWNER_ID,
      PROJECT_A,
      { niche: 'New niche', ...ids() },
      { now: () => new Date(NOW.getTime() + 120_000) },
    );
    expect(second.changed).toBe(false);
    expect(second.changedAt).toBe(first.changedAt);
    const audits = (await auditRows(db, PROJECT_A)).filter(
      (entry) => entry.action === 'project.niche_changed',
    );
    expect(audits).toHaveLength(1);
  });

  it('refuses foreign/missing projects as NOT_FOUND and invalid input as INVALID_INPUT', async () => {
    await expect(
      applyApprovedNicheChange(db, OTHER_OWNER_ID, PROJECT_A, { niche: 'Niche', ...ids() }),
    ).rejects.toBeInstanceOf(ProjectNotFound);
    await expect(
      applyApprovedNicheChange(db, OWNER_ID, randomUUID(), { niche: 'Niche', ...ids() }),
    ).rejects.toBeInstanceOf(ProjectNotFound);
    await expect(
      applyApprovedNicheChange(db, '', PROJECT_A, { niche: 'Niche', ...ids() }),
    ).rejects.toBeInstanceOf(ProjectNotFound);

    for (const niche of ['', '   ', 'x'.repeat(201)]) {
      await expect(
        applyApprovedNicheChange(db, OWNER_ID, PROJECT_A, { niche, ...ids() }),
      ).rejects.toBeInstanceOf(InvalidProjectInput);
    }
    for (const bad of [
      { ...ids(), planChangeId: ' ' },
      { ...ids(), approvalId: '' },
      { ...ids(), contentHash: '   ' },
    ]) {
      await expect(
        applyApprovedNicheChange(db, OWNER_ID, PROJECT_A, { niche: 'Niche', ...bad }),
      ).rejects.toBeInstanceOf(InvalidProjectInput);
    }
    const [row] = await db.select().from(projects).where(eq(projects.projectId, PROJECT_A));
    expect(row?.niche).toBe(NICHE);
  });

  it('leaves retired and other-unit tables untouched', async () => {
    await db.insert(playbookEntries).values({
      pattern: 'retired pattern',
      kind: 'hook',
      evidenceSummary: 'evidence',
      confidence: 'weak',
      firstSeenAt: NOW,
    });
    const before = (await db.execute(
      sql`SELECT count(*)::int AS count FROM decision_record`,
    )) as { rows: Array<Record<string, unknown>> };
    await applyApprovedNicheChange(db, OWNER_ID, PROJECT_A, { niche: 'Another niche', ...ids() });
    const after = (await db.execute(
      sql`SELECT count(*)::int AS count FROM decision_record`,
    )) as { rows: Array<Record<string, unknown>> };
    expect(after.rows[0]).toEqual(before.rows[0]);
    const retired = await db.select().from(playbookEntries);
    expect(retired).toHaveLength(1);
  });
});
