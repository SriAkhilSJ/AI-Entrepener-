/**
 * Step 6 — BR1.11: one entry per mutation, and a mutation that cannot be
 * recorded does not happen.
 *
 * The point of these tests is the second half of that sentence. "Audited" is easy
 * to claim when the append succeeds; the rule is only real if a refused append
 * takes the change with it.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { eq } from 'drizzle-orm';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { appendAudit } from '../../src/foundation/audit/writer';
import { AuditContractViolation, withAudit } from '../../src/foundation/audit/unit-of-work';
import { auditEntries, projectSettings } from '../../src/foundation/db/schema';
import { scope, type ProjectId } from '../../src/foundation/db/tenancy';
import { projectRepo, type Project } from '../../src/foundation/project/repo';
import { NOW, aProject, anOwner, auditRows, refusal, resetU1, stepClock } from '../fixtures/u1';

let db: Db;
let ownerId: string;
let project: Project;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
  ownerId = anOwner();
  project = await aProject(db, ownerId, {}, stepClock());
});

async function cadenceOf(projectId: ProjectId): Promise<string | undefined> {
  const [row] = await db.select().from(projectSettings).where(scope(projectId).where(projectSettings));
  return row?.postingCadence;
}

describe('one entry per mutation', () => {
  it('appends exactly one entry when a project is created', async () => {
    const entries = await auditRows(db, project.projectId);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual(
      expect.objectContaining({
        projectId: project.projectId,
        actor: 'owner',
        action: 'project.created',
        subjectKind: 'project',
        subjectId: project.projectId,
      }),
    );
    expect(entries[0]?.occurredAt).toBeInstanceOf(Date);
    expect(entries[0]?.occurredAt.getTime()).toBe(NOW.getTime());
  });

  it('appends one more for a settings update, carrying what changed', async () => {
    const mine = projectRepo(ownerId, { db, now: stepClock(new Date(NOW.getTime() + 60_000)) });
    await mine.updateSettings(project.projectId, { postingCadence: 'weekly' });

    const entries = await auditRows(db, project.projectId);
    expect(entries).toHaveLength(2);
    expect(entries[1]?.action).toBe('project.settings_updated');
    expect((entries[1]?.details as { changed: string[] }).changed).toContain('postingCadence');
  });

  it('appends one more for a lifecycle change, carrying the move it made', async () => {
    const mine = projectRepo(ownerId, { db, now: stepClock(new Date(NOW.getTime() + 60_000)) });
    await mine.setLifecycle(project.projectId, 'Active', 'the first run finished');

    const entries = await auditRows(db, project.projectId);
    expect(entries).toHaveLength(2);
    expect(entries[1]?.action).toBe('project.lifecycle_changed');
    expect(entries[1]?.details).toEqual({
      from: 'Initializing',
      to: 'Active',
      reason: 'the first run finished',
    });
  });

  it('accepts a portfolio-level entry with no project', async () => {
    const entryId = await appendAudit(db, {
      projectId: null,
      actor: 'system',
      action: 'portfolio.read',
      subjectKind: 'portfolio',
      subjectId: 'all',
    });
    const [row] = await db.select().from(auditEntries).where(eq(auditEntries.entryId, entryId));
    expect(row?.entryId).toBe(entryId);
    expect(row?.projectId).toBeNull();
  });
});

describe('a refused append takes the mutation with it', () => {
  it('rolls the change back when the entry cannot be written (BR1.11)', async () => {
    expect(
      await refusal(
        withAudit(db, async (tx, audit) => {
          await tx
            .update(projectSettings)
            .set({ postingCadence: 'weekly' })
            .where(scope(project.projectId).where(projectSettings));
          await audit({
            projectId: project.projectId,
            actor: 'owner',
            action: 'x'.repeat(81), // one character too long: the check refuses it
            subjectKind: 'project',
            subjectId: project.projectId,
          });
        }),
      ),
    ).toMatch(/audit_entry_action_check/);

    expect(await cadenceOf(project.projectId)).toBe('daily');
    expect(await auditRows(db, project.projectId)).toHaveLength(1);
  });

  it('refuses a mutation that appends nothing, and writes nothing', async () => {
    await expect(
      withAudit(db, async (tx) => {
        await tx
          .update(projectSettings)
          .set({ postingCadence: 'weekly' })
          .where(scope(project.projectId).where(projectSettings));
      }),
    ).rejects.toBeInstanceOf(AuditContractViolation);

    expect(await cadenceOf(project.projectId)).toBe('daily');
  });

  it('refuses a mutation that appends twice', async () => {
    const entry = {
      projectId: project.projectId,
      actor: 'owner' as const,
      action: 'project.settings_updated',
      subjectKind: 'project',
      subjectId: project.projectId,
    };
    await expect(
      withAudit(db, async (_tx, audit) => {
        await audit(entry);
        await audit(entry);
      }),
    ).rejects.toBeInstanceOf(AuditContractViolation);

    expect(await auditRows(db, project.projectId)).toHaveLength(1);
  });

  it('refuses an entry for a project that does not exist', async () => {
    await expect(
      appendAudit(db, {
        projectId: '00000000-0000-4000-8000-000000000000' as ProjectId,
        actor: 'system',
        action: 'project.created',
        subjectKind: 'project',
        subjectId: '00000000-0000-4000-8000-000000000000',
      }),
    ).rejects.toThrow();
    expect(await auditRows(db)).toHaveLength(1);
  });
});

describe('withAudit as a unit of work', () => {
  it('returns the work’s value and commits both halves', async () => {
    const value = await withAudit(db, async (tx, audit) => {
      await audit({
        projectId: project.projectId,
        actor: 'owner',
        action: 'project.renamed',
        subjectKind: 'project',
        subjectId: project.projectId,
        details: { name: 'Renamed' },
      });
      const [row] = await tx.select().from(projectSettings).where(scope(project.projectId).where(projectSettings));
      return row?.approvalSlaHours;
    });

    expect(value).toBe(24);
    expect(await auditRows(db, project.projectId)).toHaveLength(2);
  });
});
