/**
 * Step 6 — AT32: nothing crosses a project boundary, and nothing crosses an
 * owner boundary.
 *
 * The two projects here belong to two different owners, which makes every
 * assertion do double duty: a read that leaks across the project filter also
 * leaks across the owner filter, and both are the same failure in production.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { appendAudit } from '../../src/foundation/audit/writer';
import { auditEntries, projectSettings, secrets } from '../../src/foundation/db/schema';
import { MissingProjectScope, asProjectId, scope, type ProjectId } from '../../src/foundation/db/tenancy';
import {
  ProjectNotFound,
  projectRepo,
  type Project,
} from '../../src/foundation/project/repo';
import { NOW, aProject, anOwner, auditRows, resetU1, stepClock } from '../fixtures/u1';

let db: Db;
let ownerA: string;
let ownerB: string;
let projectA: Project;
let projectB: Project;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
  ownerA = anOwner();
  ownerB = anOwner();
  const clock = stepClock();
  projectA = await aProject(db, ownerA, { name: 'Alpha' }, clock);
  projectB = await aProject(db, ownerB, { name: 'Beta' }, clock);
});

describe('the scope guard', () => {
  it('refuses an absent, blank or malformed project id with MISSING_PROJECT_SCOPE', () => {
    for (const bad of [undefined, null, '', '   ', 'not-a-uuid', 42, {}]) {
      let thrown: unknown;
      try {
        scope(bad);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, `${String(bad)} should be refused`).toBeInstanceOf(MissingProjectScope);
      expect((thrown as MissingProjectScope).code).toBe('MISSING_PROJECT_SCOPE');
      expect((thrown as MissingProjectScope).retryable).toBe(false);
    }
  });

  it('accepts a uuid and produces the one predicate a query is filtered by', async () => {
    const guard = scope(projectA.projectId);
    expect(guard.projectId).toBe(projectA.projectId);

    const mine = await db.select().from(projectSettings).where(guard.where(projectSettings));
    expect(mine).toHaveLength(1);
    expect(mine[0]!.projectId).toBe(projectA.projectId);

    const theirs = await db.select().from(projectSettings).where(scope(projectB.projectId).where(projectSettings));
    expect(theirs).toHaveLength(1);
    expect(theirs[0]!.projectId).toBe(projectB.projectId);
  });

  it('brands an id only when it is a real one', () => {
    expect(asProjectId(projectA.projectId)).toBe(projectA.projectId);
    expect(() => asProjectId('')).toThrow(MissingProjectScope);
  });
});

describe('the project repository across a boundary (AT32)', () => {
  it('returns nothing from `get` for another owner’s project', async () => {
    const mine = projectRepo(ownerA, { db });
    expect(await mine.get(projectA.projectId)).not.toBeNull();
    expect(await mine.get(projectB.projectId)).toBeNull();
  });

  it('returns only the owner’s projects from `list` (BR1.14)', async () => {
    const listed = await projectRepo(ownerA, { db }).list();
    expect(listed.map((project) => project.projectId)).toEqual([projectA.projectId]);
    const theirs = await projectRepo(ownerB, { db }).list();
    expect(theirs.map((project) => project.projectId)).toEqual([projectB.projectId]);
  });

  it('refuses `updateSettings` on another owner’s project and leaves it unchanged', async () => {
    const mine = projectRepo(ownerA, { db });
    await expect(
      mine.updateSettings(projectB.projectId, { postingCadence: 'weekly' }),
    ).rejects.toBeInstanceOf(ProjectNotFound);

    const [row] = await db
      .select()
      .from(projectSettings)
      .where(scope(projectB.projectId).where(projectSettings));
    expect(row?.postingCadence).toBe('daily');
  });

  it('refuses `setLifecycle` on another owner’s project and leaves its state alone', async () => {
    const mine = projectRepo(ownerA, { db });
    await expect(mine.setLifecycle(projectB.projectId, 'Paused', 'not yours')).rejects.toBeInstanceOf(
      ProjectNotFound,
    );
    expect((await projectRepo(ownerB, { db }).get(projectB.projectId))?.lifecycle).toBe('Initializing');
  });

  it('refuses a write that names no project, before touching the database', async () => {
    const mine = projectRepo(ownerA, { db });
    await expect(mine.get('' as ProjectId)).rejects.toBeInstanceOf(MissingProjectScope);
    await expect(mine.updateSettings('' as ProjectId, { postingCadence: 'weekly' })).rejects.toBeInstanceOf(
      MissingProjectScope,
    );
    await expect(mine.setLifecycle('' as ProjectId, 'Paused', '')).rejects.toBeInstanceOf(
      MissingProjectScope,
    );
  });
});

describe('the audit and the secrets across a boundary (AT32)', () => {
  it('shows one project’s audit entries to that project only', async () => {
    await appendAudit(db, {
      projectId: projectA.projectId,
      actor: 'owner',
      action: 'project.created',
      subjectKind: 'project',
      subjectId: projectA.projectId,
      occurredAt: NOW,
    });

    const underA = await db.select().from(auditEntries).where(scope(projectA.projectId).where(auditEntries));
    expect(underA).toHaveLength(2); // the create's entry and the one just appended

    const underB = await db.select().from(auditEntries).where(scope(projectB.projectId).where(auditEntries));
    expect(underB).toHaveLength(1); // project B's own create, and nothing of A's

    // And the fixture's own reader sees the same thing.
    expect(await auditRows(db, projectA.projectId)).toHaveLength(2);
    expect(await auditRows(db, projectB.projectId)).toHaveLength(1);
  });

  it('refuses an audit append that names no valid project, and writes nothing', async () => {
    await expect(
      appendAudit(db, {
        projectId: 'nope' as ProjectId,
        actor: 'owner',
        action: 'project.created',
        subjectKind: 'project',
        subjectId: 'nope',
      }),
    ).rejects.toBeInstanceOf(MissingProjectScope);
    // Still the two entries the two projects were created with, and no third.
    expect(await db.select().from(auditEntries)).toHaveLength(2);
  });

  it('never returns another project’s secret under this project’s scope', async () => {
    await db
      .insert(secrets)
      .values({ projectId: projectA.projectId, kind: 'instagram_token', ciphertext: 'aXY=', keyVersion: 1 });

    const underA = await db.select().from(secrets).where(scope(projectA.projectId).where(secrets));
    expect(underA).toHaveLength(1);
    const underB = await db.select().from(secrets).where(scope(projectB.projectId).where(secrets));
    expect(underB).toHaveLength(0);
  });
});
