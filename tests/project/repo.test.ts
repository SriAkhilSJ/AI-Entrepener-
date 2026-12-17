/**
 * Step 6 — the composed C1 shape, the defaults a new project gets, and the
 * settings upsert.
 *
 * Every test reads the database back through the repository or directly, so a
 * claim like "the defaults are written" is checked against the rows rather than
 * against the object the call happened to return.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { lifecycleStates, projectSettings, projects } from '../../src/foundation/db/schema';
import { scope } from '../../src/foundation/db/tenancy';
import {
  InvalidProjectInput,
  ProjectNotFound,
  projectRepo,
  type ProjectId,
} from '../../src/foundation/project/repo';
import { NOW, anOwner, auditRows, resetU1, stepClock } from '../fixtures/u1';

let db: Db;
let ownerId: string;

beforeAll(async () => {
  db = await openTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

beforeEach(async () => {
  await resetU1(db);
  ownerId = anOwner();
});

function repo(now: () => Date = () => NOW) {
  return projectRepo(ownerId, { db, now });
}

describe('ProjectRepo.create', () => {
  it('returns the composed C1 shape, with every field and nothing else', async () => {
    const project = await repo().create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });

    expect(Object.keys(project).sort()).toEqual([
      'autonomyMode',
      'businessModel',
      'createdAt',
      'lifecycle',
      'lifecycleReason',
      'name',
      'niche',
      'projectId',
    ]);
    expect(project.autonomyMode).toBe('Assisted');
    expect(project.lifecycle).toBe('Initializing');
    expect(project.lifecycleReason).toBe('');
    expect(project.createdAt).toBe(NOW.toISOString());
  });

  it('writes the settings and the starting state in the same transaction', async () => {
    const project = await repo().create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'affiliate',
    });

    const [settings] = await db
      .select()
      .from(projectSettings)
      .where(scope(project.projectId).where(projectSettings));
    expect(settings).toEqual(
      expect.objectContaining({ postingCadence: 'daily', approvalSlaHours: 24 }),
    );

    const [state] = await db
      .select()
      .from(lifecycleStates)
      .where(scope(project.projectId).where(lifecycleStates));
    expect(state?.state).toBe('Initializing');
  });

  it('trims the name and the niche before writing them', async () => {
    const project = await repo().create({
      name: '  Niche Notes  ',
      niche: '  Personal finance  ',
      businessModel: 'both',
    });
    const [row] = await db.select().from(projects).where(scope(project.projectId).where(projects));
    expect(row?.name).toBe('Niche Notes');
    expect(row?.niche).toBe('Personal finance');
  });

  it('refuses a blank name and writes no project (BR1.3)', async () => {
    let thrown: unknown;
    try {
      await repo().create({ name: '   ', niche: 'Personal finance', businessModel: 'content' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidProjectInput);
    expect((thrown as InvalidProjectInput).field).toBe('name');
    expect((thrown as InvalidProjectInput).code).toBe('INVALID_INPUT');
    expect(await db.select().from(projects)).toHaveLength(0);
  });

  it('refuses an unknown field rather than dropping it', async () => {
    await expect(
      repo().create({
        name: 'Niche Notes',
        niche: 'Personal finance',
        businessModel: 'content',
        surprise: true,
      } as never),
    ).rejects.toBeInstanceOf(InvalidProjectInput);
  });

  it('refuses a business model outside the vocabulary', async () => {
    await expect(
      repo().create({ name: 'Niche Notes', niche: 'Personal finance', businessModel: 'creator' as never }),
    ).rejects.toBeInstanceOf(InvalidProjectInput);
  });
});

describe('ProjectRepo.get and list', () => {
  it('composes the lifecycle row into the project', async () => {
    const clock = stepClock();
    const mine = projectRepo(ownerId, { db, now: clock });
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });
    await mine.setLifecycle(created.projectId, 'Active', 'the first run finished');

    const read = await mine.get(created.projectId);
    expect(read).toEqual(
      expect.objectContaining({
        projectId: created.projectId,
        lifecycle: 'Active',
        lifecycleReason: 'the first run finished',
      }),
    );
  });

  it('returns null for a project that is not there', async () => {
    const missing = '00000000-0000-4000-8000-000000000000' as ProjectId;
    expect(await repo().get(missing)).toBeNull();
  });

  it('lists the owner’s projects in creation order', async () => {
    const clock = stepClock();
    const mine = projectRepo(ownerId, { db, now: clock });
    const first = await mine.create({ name: 'First', niche: 'one', businessModel: 'content' });
    const second = await mine.create({ name: 'Second', niche: 'two', businessModel: 'both' });
    const third = await mine.create({ name: 'Third', niche: 'three', businessModel: 'affiliate' });

    const listed = await mine.list();
    expect(listed.map((project) => project.projectId)).toEqual([
      first.projectId,
      second.projectId,
      third.projectId,
    ]);
  });
});

describe('ProjectRepo.updateSettings', () => {
  it('patches the settings row it already has', async () => {
    const mine = repo();
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });

    const updated = await mine.updateSettings(created.projectId, {
      postingCadence: 'twice_weekly',
      approvalSlaHours: 12,
    });
    expect(updated.projectId).toBe(created.projectId);

    const [row] = await db
      .select()
      .from(projectSettings)
      .where(scope(created.projectId).where(projectSettings));
    expect(row?.postingCadence).toBe('twice_weekly');
    expect(row?.approvalSlaHours).toBe(12);
  });

  it('creates the settings row with defaults when it is missing', async () => {
    const mine = repo();
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });
    await db.delete(projectSettings).where(scope(created.projectId).where(projectSettings));

    await mine.updateSettings(created.projectId, { approvalSlaHours: 48 });

    const [row] = await db
      .select()
      .from(projectSettings)
      .where(scope(created.projectId).where(projectSettings));
    expect(row).toEqual(
      expect.objectContaining({ postingCadence: 'daily', approvalSlaHours: 48 }),
    );
  });

  it('records only the fields whose value actually moved (BR1.6)', async () => {
    const mine = projectRepo(ownerId, { db, now: stepClock() });
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });

    // Same values the create wrote: the request changes nothing, and the entry says so.
    await mine.updateSettings(created.projectId, { postingCadence: 'daily', approvalSlaHours: 24 });
    let changes = (await auditRows(db, created.projectId)).filter(
      (entry) => entry.action === 'project.settings_updated',
    );
    expect(changes).toHaveLength(1);
    expect((changes[0]?.details as { changed: string[] }).changed).toEqual([]);

    // One field moves, the other does not: only the one that moved is named.
    const [before] = await db
      .select()
      .from(projectSettings)
      .where(scope(created.projectId).where(projectSettings));
    await mine.updateSettings(created.projectId, { postingCadence: 'weekly', approvalSlaHours: 24 });

    changes = (await auditRows(db, created.projectId)).filter(
      (entry) => entry.action === 'project.settings_updated',
    );
    expect(changes).toHaveLength(2);
    expect((changes[1]?.details as { changed: string[] }).changed).toEqual(['postingCadence']);

    const [after] = await db
      .select()
      .from(projectSettings)
      .where(scope(created.projectId).where(projectSettings));
    expect(after?.postingCadence).toBe('weekly');
    expect(after?.approvalSlaHours).toBe(24);
    expect(before?.approvalSlaHours).toBe(24);
  });

  it('records the previous business model when it changes (BR1.6)', async () => {
    const mine = repo();
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });

    const updated = await mine.updateSettings(created.projectId, { businessModel: 'own_product' });
    expect(updated.businessModel).toBe('own_product');

    const entries = await auditRows(db, created.projectId);
    const change = entries.find((entry) => entry.action === 'project.settings_updated');
    expect((change?.details as { businessModel?: unknown }).businessModel).toEqual({
      from: 'content',
      to: 'own_product',
    });
  });

  it('refuses an empty patch and an out-of-range SLA', async () => {
    const mine = repo();
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });
    await expect(mine.updateSettings(created.projectId, {} as never)).rejects.toBeInstanceOf(
      InvalidProjectInput,
    );
    await expect(
      mine.updateSettings(created.projectId, { approvalSlaHours: 200 }),
    ).rejects.toBeInstanceOf(InvalidProjectInput);
  });

  it('refuses a project that is not there', async () => {
    const missing = '00000000-0000-4000-8000-000000000000' as ProjectId;
    await expect(
      repo().updateSettings(missing, { postingCadence: 'weekly' }),
    ).rejects.toBeInstanceOf(ProjectNotFound);
  });
});

describe('ProjectRepo.setLifecycle', () => {
  it('writes the state and the reason, and returns the composed project', async () => {
    const clock = stepClock();
    const mine = projectRepo(ownerId, { db, now: clock });
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });

    const running = await mine.setLifecycle(created.projectId, 'Active', 'the first run finished');
    expect(running.lifecycle).toBe('Active');
    expect(running.lifecycleReason).toBe('the first run finished');
    expect(running.projectId).toBe(created.projectId);

    const paused = await mine.setLifecycle(created.projectId, 'Paused', 'owner is travelling');
    expect(paused.lifecycle).toBe('Paused');
    expect(paused.lifecycleReason).toBe('owner is travelling');
    expect((await mine.get(created.projectId))?.lifecycle).toBe('Paused');
  });

  it('keeps every record when the project is paused (BR1.5)', async () => {
    const mine = repo();
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });
    // Initializing → Active → Paused is the legal route to a pause (§W4).
    await mine.setLifecycle(created.projectId, 'Active', 'the first run finished');
    const before = await auditRows(db, created.projectId);

    await mine.setLifecycle(created.projectId, 'Paused', 'a break');

    const after = await auditRows(db, created.projectId);
    expect(after.length).toBe(before.length + 1);
    expect(await db.select().from(projectSettings).where(scope(created.projectId).where(projectSettings))).toHaveLength(1);
    expect(await mine.get(created.projectId)).not.toBeNull();
  });

  it('refuses a move to Error with no reason', async () => {
    const mine = repo();
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });
    await expect(mine.setLifecycle(created.projectId, 'Error', '   ')).rejects.toBeInstanceOf(
      InvalidProjectInput,
    );
  });

  it('refuses a reason longer than 280 characters and a state outside the vocabulary', async () => {
    const mine = repo();
    const created = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });
    await expect(
      mine.setLifecycle(created.projectId, 'Error', 'x'.repeat(281)),
    ).rejects.toBeInstanceOf(InvalidProjectInput);
    await expect(
      mine.setLifecycle(created.projectId, 'Running' as never, ''),
    ).rejects.toBeInstanceOf(InvalidProjectInput);
  });
});
