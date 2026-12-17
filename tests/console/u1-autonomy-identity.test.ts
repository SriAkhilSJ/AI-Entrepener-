import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';

import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { readOwnerIdentity } from '../../src/foundation/auth/owner-profile';
import {
  InvalidProjectInput,
  ProjectNotFound,
  projectRepo,
  setAutonomyMode,
} from '../../src/foundation/project/repo';
import { MissingProjectScope } from '../../src/foundation/db/tenancy';
import { closeTestDb, openTestDb, NOW } from '../setup';
import { freshConsoleDb, type ConsoleFixture } from './helpers';

let db: Db;
let fx: ConsoleFixture;

beforeAll(async () => {
  db = await openTestDb();
  fx = await freshConsoleDb(db);
});

afterAll(async () => {
  await closeTestDb();
});

describe('U1 additive setAutonomyMode', () => {
  it('updates autonomy mode and appends project.autonomy_mode_changed audit with from/to', async () => {
    const project = await setAutonomyMode(db, fx.ownerId, fx.projectId, 'Autonomous', {
      now: () => NOW,
    });
    expect(project.autonomyMode).toBe('Autonomous');
    const audits = await db
      .select()
      .from(auditEntries)
      .where(
        and(
          eq(auditEntries.projectId, fx.projectId),
          eq(auditEntries.action, 'project.autonomy_mode_changed'),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.subjectKind).toBe('project');
    expect(audits[0]?.subjectId).toBe(fx.projectId);
    expect(audits[0]?.details).toEqual({ from: 'Assisted', to: 'Autonomous' });
  });

  it('is idempotent for the same mode and appends no audit', async () => {
    const before = await db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, 'project.autonomy_mode_changed'));
    const project = await setAutonomyMode(db, fx.ownerId, fx.projectId, 'Autonomous', {
      now: () => NOW,
    });
    expect(project.autonomyMode).toBe('Autonomous');
    const after = await db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, 'project.autonomy_mode_changed'));
    expect(after.length).toBe(before.length);
  });

  it('rejects unknown mode as InvalidProjectInput and writes nothing', async () => {
    await expect(
      setAutonomyMode(db, fx.ownerId, fx.projectId, 'Uncontrolled', { now: () => NOW }),
    ).rejects.toBeInstanceOf(InvalidProjectInput);
    const project = await projectRepo(fx.ownerId, { db, now: () => NOW }).get(
      fx.projectId as never,
    );
    expect(project?.autonomyMode).toBe('Autonomous');
  });

  it('refuses a foreign owner project with ProjectNotFound and a missing scope with MissingProjectScope', async () => {
    await expect(
      setAutonomyMode(db, fx.secondOwnerId, fx.projectId, 'Advisory', { now: () => NOW }),
    ).rejects.toBeInstanceOf(ProjectNotFound);
    await expect(
      setAutonomyMode(db, fx.ownerId, '', 'Advisory', { now: () => NOW }),
    ).rejects.toBeInstanceOf(MissingProjectScope);
  });
});

describe('U1 additive readOwnerIdentity', () => {
  it('returns only ownerId and email, never the password hash', async () => {
    const identity = await readOwnerIdentity(db, fx.ownerId);
    expect(identity).toEqual({ ownerId: fx.ownerId, email: fx.ownerEmail });
    expect(Object.keys(identity ?? {})).toEqual(['ownerId', 'email']);
    expect(JSON.stringify(identity)).not.toMatch(/password/i);
  });

  it('returns null for an unknown or malformed owner id', async () => {
    expect(await readOwnerIdentity(db, '00000000-0000-4000-8000-000000000000')).toBeNull();
    expect(await readOwnerIdentity(db, 'not-a-uuid')).toBeNull();
  });
});
