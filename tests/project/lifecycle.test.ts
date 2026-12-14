/**
 * Step 8 (business logic) — BR1.4: lifecycle moves are a closed set.
 *
 * Two halves. The first walks the table itself: every state, every target, and
 * `canTransition` agreeing with §W4's list row by row. The second drives the real
 * repository, because the table being right is not the same as the repository using
 * it — a refusal must leave the state alone and be recorded.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeTestDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { lifecycleStates, projectSettings, type LifecycleStateValue } from '../../src/foundation/db/schema';
import { scope } from '../../src/foundation/db/tenancy';
import {
  LIFECYCLE_STATES,
  LIFECYCLE_TRANSITIONS,
  IllegalTransition,
  allowedNext,
  assertTransition,
  canTransition,
  requiresReason,
} from '../../src/foundation/project/lifecycle';
import { projectRepo, type Project } from '../../src/foundation/project/repo';
import { NOW, aProject, anOwner, auditRows, resetU1, stepClock } from '../fixtures/u1';

/**
 * §W4's pairs, written out again by hand. The table is the implementation; this is
 * the spec. If they ever disagree, the test fails rather than the product.
 */
const ALLOWED: [LifecycleStateValue, LifecycleStateValue][] = [
  ['Not Started', 'Initializing'],
  ['Initializing', 'Active'],
  ['Initializing', 'Error'],
  ['Active', 'Working'],
  ['Working', 'Active'],
  ['Active', 'Waiting for Approval'],
  ['Working', 'Waiting for Approval'],
  ['Waiting for Approval', 'Waiting for Trigger'],
  ['Waiting for Trigger', 'Active'],
  ['Active', 'Paused'],
  ['Working', 'Paused'],
  ['Waiting for Approval', 'Paused'],
  ['Waiting for Trigger', 'Paused'],
  ['Paused', 'Active'],
  ['Active', 'Error'],
  ['Working', 'Error'],
  ['Initializing', 'Error'],
  ['Paused', 'Error'],
  ['Error', 'Paused'],
  ['Error', 'Active'],
];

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

describe('the transition table (§W4)', () => {
  it('allows exactly the pairs the spec lists, and every one of them', () => {
    const allowed = new Set(ALLOWED.map(([from, to]) => `${from}→${to}`));

    for (const from of LIFECYCLE_STATES) {
      for (const to of LIFECYCLE_STATES) {
        const key = `${from}→${to}`;
        expect(canTransition(from, to), `${key} should be ${allowed.has(key) ? 'allowed' : 'refused'}`).toBe(
          allowed.has(key),
        );
      }
    }
  });

  it('has a row and an entry for all eight states, and no move to itself', () => {
    expect([...LIFECYCLE_STATES].sort()).toEqual(
      [
        'Active',
        'Error',
        'Initializing',
        'Not Started',
        'Paused',
        'Waiting for Approval',
        'Waiting for Trigger',
        'Working',
      ].sort(),
    );
    for (const state of LIFECYCLE_STATES) {
      expect(LIFECYCLE_TRANSITIONS[state], `${state} has no row`).toBeDefined();
      expect(canTransition(state, state), `${state}→${state} must not be allowed`).toBe(false);
    }
  });

  it('keeps Paused and Error reversible, and Error never terminal (§W4)', () => {
    expect(allowedNext('Paused')).toContain('Active');
    expect(allowedNext('Error')).toEqual(expect.arrayContaining(['Paused', 'Active']));
    expect(canTransition('Paused', 'Error')).toBe(true);
  });

  it('throws IllegalTransition naming both ends of a refused move', () => {
    let thrown: unknown;
    try {
      assertTransition('Not Started', 'Paused');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(IllegalTransition);
    expect((thrown as IllegalTransition).code).toBe('ILLEGAL_TRANSITION');
    expect((thrown as IllegalTransition).from).toBe('Not Started');
    expect((thrown as IllegalTransition).to).toBe('Paused');
    expect(() => assertTransition('Active', 'Paused')).not.toThrow();
  });

  it('asks for a reason only on a move to Error (§W4 §3)', () => {
    expect(requiresReason('Error')).toBe(true);
    for (const state of LIFECYCLE_STATES.filter((value) => value !== 'Error')) {
      expect(requiresReason(state)).toBe(false);
    }
  });
});

describe('the repository obeys the table', () => {
  async function stateRow(projectId: string) {
    const [row] = await db
      .select()
      .from(lifecycleStates)
      .where(scope(projectId).where(lifecycleStates));
    return row;
  }

  it('walks the legal route to a pause and back to active', async () => {
    const mine = projectRepo(ownerId, { db, now: stepClock() });
    const created = await mine.create({ name: 'Niche Notes', niche: 'Personal finance', businessModel: 'content' });

    expect((await mine.setLifecycle(created.projectId, 'Active', 'the first run finished')).lifecycle).toBe('Active');
    expect((await mine.setLifecycle(created.projectId, 'Paused', 'a break')).lifecycle).toBe('Paused');
    expect((await mine.setLifecycle(created.projectId, 'Active', 'back again')).lifecycle).toBe('Active');
  });

  it('refuses an illegal move, leaves the state alone and records the refusal', async () => {
    const mine = projectRepo(ownerId, { db, now: stepClock() });
    const created = await mine.create({ name: 'Niche Notes', niche: 'Personal finance', businessModel: 'content' });

    let thrown: unknown;
    try {
      // Initializing → Paused is not a move §W4 allows.
      await mine.setLifecycle(created.projectId, 'Paused', 'a break');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(IllegalTransition);
    expect((await stateRow(created.projectId))?.state).toBe('Initializing');
    expect((await mine.get(created.projectId))?.lifecycle).toBe('Initializing');

    const entries = await auditRows(db, created.projectId);
    const refusal = entries.find((entry) => entry.action === 'project.lifecycle_refused');
    expect(refusal).toBeDefined();
    expect(refusal?.details).toEqual({ from: 'Initializing', to: 'Paused', reason: 'a break' });
    // The refusal is recorded; the move it refused is not.
    expect(entries.some((entry) => entry.action === 'project.lifecycle_changed')).toBe(false);
  });

  it('treats Error as recoverable in both directions (§W4)', async () => {
    const mine = projectRepo(ownerId, { db, now: stepClock() });
    const created = await mine.create({ name: 'Niche Notes', niche: 'Personal finance', businessModel: 'content' });

    const failed = await mine.setLifecycle(created.projectId, 'Error', 'the Instagram token was revoked');
    expect(failed.lifecycle).toBe('Error');
    expect(failed.lifecycleReason).toBe('the Instagram token was revoked');

    // The owner acknowledges the error: Error → Paused.
    expect((await mine.setLifecycle(created.projectId, 'Paused', 'seen')).lifecycle).toBe('Paused');

    const retried = await mine.setLifecycle(created.projectId, 'Active', 'trying again');
    expect(retried.lifecycle).toBe('Active');
  });

  it('keeps every record and the connection through a pause (BR1.5)', async () => {
    const mine = projectRepo(ownerId, { db, now: stepClock() });
    const created: Project = await mine.create({
      name: 'Niche Notes',
      niche: 'Personal finance',
      businessModel: 'content',
    });
    await mine.setLifecycle(created.projectId, 'Active', 'running');

    const before = {
      settings: await db.select().from(projectSettings).where(scope(created.projectId).where(projectSettings)),
      audit: await auditRows(db, created.projectId),
    };

    await mine.setLifecycle(created.projectId, 'Paused', 'a break');

    const after = {
      settings: await db.select().from(projectSettings).where(scope(created.projectId).where(projectSettings)),
      audit: await auditRows(db, created.projectId),
    };
    expect(after.settings).toEqual(before.settings);
    expect(after.audit.length).toBe(before.audit.length + 1);
    expect(after.audit.some((entry) => entry.action === 'project.lifecycle_changed')).toBe(true);
    expect(await mine.get(created.projectId)).not.toBeNull();
  });

  it('requires a reason for Error, before it consults the table', async () => {
    const mine = projectRepo(ownerId, { db, now: stepClock() });
    const created = await aProject(db, ownerId, {}, stepClock());
    await expect(mine.setLifecycle(created.projectId, 'Error', '  ')).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      field: 'reason',
    });
    expect((await stateRow(created.projectId))?.state).toBe('Initializing');
  });

  it('refuses a move from another owner’s hands without recording a state change', async () => {
    const created = await aProject(db, ownerId, {}, stepClock());
    const intruder = projectRepo(anOwner(), { db });
    await expect(intruder.setLifecycle(created.projectId, 'Active', '')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(NOW).toBeInstanceOf(Date);
    expect((await stateRow(created.projectId))?.state).toBe('Initializing');
  });
});
