/**
 * The repository layer (u3-mind, plan Step 6).
 *
 * Reads and writes only, so these are assertions about what a query returns:
 * "the newest run", "the weeks before this one, oldest first", "the change whose
 * effect the next reading must measure", and — the two that matter most — a
 * re-run of a week updating rather than duplicating, and a retired playbook entry
 * staying readable.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeTestDb, DAY, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import {
  acquireRunLease,
  analysisForWeek,
  analysesBefore,
  attachQueueItem,
  ensureStopLoss,
  finishRun,
  getPlaybookEntry,
  getPlanChange,
  insertPlanChange,
  insertRun,
  latestAnalysisRow,
  latestPlanChanges,
  latestRun,
  listPlaybook,
  measurePlanChange,
  missedRunSince,
  openPlanChange,
  planChangeForAnalysis,
  recentRuns,
  releaseRunLease,
  runLeaseHolder,
  runStartedSince,
  saveAnalysis,
  saveStopLoss,
  setPlanChangeState,
  unmeasuredAppliedChange,
  upsertPlaybookEntry,
} from '../../src/foundation/mind/store';
import { analysisWrite, NOW, playbookWrite } from './helpers';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
});

async function aRun(state: 'running' | 'produced' | 'nothing' | 'defect' | 'failed' | 'missed', at: Date = NOW): Promise<string> {
  const inserted = await insertRun(db, { trigger: 'daily', startedAt: at });
  if (!inserted.ok) throw new Error('the run could not be inserted');
  await finishRun(db, {
    runId: inserted.value.runId,
    state,
    finishedAt: at,
    angle: null,
    angleBasis: null,
    tokensUsed: 0,
    postDrafts: 0,
    replyDrafts: 0,
    listingDrafts: 0,
    refusedDrafts: 0,
    note: null,
  });
  return inserted.value.runId;
}

describe('runs', () => {
  it('returns the newest run, whatever its state', async () => {
    const older = await aRun('produced', new Date(NOW.getTime() - DAY));
    const newer = await aRun('nothing', NOW);

    const latest = await latestRun(db);
    expect(latest.ok && latest.value?.runId).toBe(newer);
    expect(latest.ok && latest.value?.runId).not.toBe(older);
  });

  it('reports a run started since a moment, filtered by state', async () => {
    await aRun('produced', new Date(NOW.getTime() - 2 * DAY));
    const today = await aRun('failed', NOW);

    const anyToday = await runStartedSince(db, new Date(NOW.getTime() - 1_000));
    expect(anyToday.ok && anyToday.value?.runId).toBe(today);

    const producedOnly = await runStartedSince(db, new Date(NOW.getTime() - 1_000), ['produced']);
    expect(producedOnly.ok && producedOnly.value).toBeNull();
  });

  it('finds the day’s missed entry, and nothing else', async () => {
    await aRun('produced', new Date(NOW.getTime() - 1_000));
    expect(await missedRunSince(db, new Date(NOW.getTime() - DAY))).toEqual({ ok: true, value: null });

    const missed = await aRun('missed', NOW);
    const found = await missedRunSince(db, new Date(NOW.getTime() - DAY));
    expect(found.ok && found.value?.runId).toBe(missed);
  });

  it('lists recent runs newest first, limited', async () => {
    await aRun('produced', new Date(NOW.getTime() - 2 * DAY));
    await aRun('nothing', new Date(NOW.getTime() - DAY));
    await aRun('defect', NOW);

    const recent = await recentRuns(db, 2);
    expect(recent.ok && recent.value.map((row) => row.state)).toEqual(['defect', 'nothing']);
  });
});

describe('weekly analyses', () => {
  it('updates the week it already has rather than duplicating it', async () => {
    await saveAnalysis(db, analysisWrite({ salesCount: 1, sentence: 'first read' }));
    await saveAnalysis(db, analysisWrite({ salesCount: 5, sentence: 'second read' }));

    const week = await analysisForWeek(db, '2026-11-30');
    expect(week.ok && week.value?.salesCount).toBe(5);
    expect(week.ok && week.value?.sentence).toBe('second read');
  });

  it('returns the newest reading, and the weeks before it oldest first', async () => {
    await saveAnalysis(db, analysisWrite({ weekStart: '2026-11-16', weekEnd: '2026-11-22' }));
    await saveAnalysis(db, analysisWrite({ weekStart: '2026-11-23', weekEnd: '2026-11-29' }));
    await saveAnalysis(db, analysisWrite({ weekStart: '2026-11-30', weekEnd: '2026-12-06' }));

    const latest = await latestAnalysisRow(db);
    expect(latest.ok && latest.value?.weekStart).toBe('2026-11-30');

    const before = await analysesBefore(db, '2026-11-30');
    expect(before.ok && before.value.map((row) => row.weekStart)).toEqual(['2026-11-16', '2026-11-23']);
  });

  it('returns null for a week with no reading', async () => {
    const week = await analysisForWeek(db, '2020-01-06');
    expect(week).toEqual({ ok: true, value: null });
  });
});

describe('the playbook', () => {
  it('hides retired entries from the active list, and still returns them to a reader', async () => {
    await upsertPlaybookEntry(db, playbookWrite({ pattern: 'the topic #invoices' }));
    await upsertPlaybookEntry(db, playbookWrite({ pattern: 'the topic #motivation', retiredAt: NOW, wins: 0 }));

    const active = await listPlaybook(db, { activeOnly: true });
    expect(active.ok && active.value.map((row) => row.pattern)).toEqual(['the topic #invoices']);

    const all = await listPlaybook(db);
    expect(all.ok && all.value).toHaveLength(2);
    expect(all.ok && all.value.some((row) => row.retiredAt !== null)).toBe(true);
  });

  it('reads one entry back by its id', async () => {
    await upsertPlaybookEntry(db, playbookWrite());
    const active = await listPlaybook(db, { activeOnly: true });
    if (!active.ok) throw new Error('the playbook could not be read');

    const entry = await getPlaybookEntry(db, active.value[0]!.playbookEntryId);
    expect(entry.ok && entry.value?.pattern).toBe('the topic #invoices');
    expect(await getPlaybookEntry(db, '00000000-0000-4000-8000-000000000000')).toEqual({ ok: true, value: null });
  });
});

describe('plan changes', () => {
  async function aChange(overrides: { applied?: boolean } = {}): Promise<string> {
    const analysis = await saveAnalysis(db, analysisWrite());
    if (!analysis.ok) throw new Error('the reading could not be saved');
    const inserted = await insertPlanChange(db, {
      analysisId: analysis.value.analysisId,
      queueItemId: null,
      weakestGate: 'clicks',
      options: [{ option: 'Add one clear call to action', why: 'a post without an ask is read and left' }],
      chosen: 'Add one clear call to action',
      expectedEffect: 'clicks above 20 in 100',
      baselineSalesCount: 4,
      baselineGateValue: 0.2,
    });
    if (!inserted.ok) throw new Error('the change could not be inserted');
    if (overrides.applied === true) {
      await setPlanChangeState(db, { planChangeId: inserted.value.planChangeId, state: 'applied', appliedAt: NOW });
    }
    return inserted.value.planChangeId;
  }

  it('finds the change proposed for one reading, and the queue item it crossed into', async () => {
    const planChangeId = await aChange();
    const analysis = await analysisForWeek(db, '2026-11-30');
    if (!analysis.ok || analysis.value === null) throw new Error('the reading is missing');

    const forAnalysis = await planChangeForAnalysis(db, analysis.value.analysisId);
    expect(forAnalysis.ok && forAnalysis.value?.planChangeId).toBe(planChangeId);

    await attachQueueItem(db, { planChangeId, queueItemId: '11111111-1111-4111-8111-111111111101' });
    const row = await getPlanChange(db, planChangeId);
    expect(row.ok && row.value?.queueItemId).toBe('11111111-1111-4111-8111-111111111101');
  });

  it('keeps a reverted change out of the open one, and an applied, unmeasured change in front of the reader', async () => {
    const applied = await aChange({ applied: true });
    const open = await openPlanChange(db);
    expect(open.ok && open.value?.planChangeId).toBe(applied);

    const unmeasured = await unmeasuredAppliedChange(db);
    expect(unmeasured.ok && unmeasured.value?.planChangeId).toBe(applied);

    await setPlanChangeState(db, { planChangeId: applied, state: 'reverted' });
    const after = await openPlanChange(db);
    expect(after.ok && after.value).toBeNull();
  });

  it('measures a change once and stops asking', async () => {
    const planChangeId = await aChange({ applied: true });
    await measurePlanChange(db, { planChangeId, outcome: 'worse', measuredAt: NOW });

    const unmeasured = await unmeasuredAppliedChange(db);
    expect(unmeasured.ok && unmeasured.value).toBeNull();

    const recent = await latestPlanChanges(db, 5);
    expect(recent.ok && recent.value[0]?.outcome).toBe('worse');
    expect(recent.ok && recent.value[0]?.outcomeMeasuredAt).toEqual(NOW);
  });
});

describe('the stop-loss row', () => {
  it('saves and reads back the count, the receipt and the last week counted', async () => {
    await ensureStopLoss(db, NOW);
    await saveStopLoss(db, {
      consecutiveZeroSaleWeeks: 3,
      firedAt: null,
      reason: null,
      lastCountedWeekStart: '2026-11-30',
      updatedAt: NOW,
    });

    const state = await ensureStopLoss(db, NOW);
    expect(state.ok && state.value.consecutiveZeroSaleWeeks).toBe(3);
    expect(state.ok && state.value.lastCountedWeekStart).toBe('2026-11-30');
  });
});

describe('the run lease (repair finding 4)', () => {
  it('lets the first holder in and refuses the second', async () => {
    const first = await acquireRunLease(db, { holder: 'a', now: NOW, ttlMs: 60_000 });
    const second = await acquireRunLease(db, { holder: 'b', now: NOW, ttlMs: 60_000 });

    expect(first.ok && first.value.acquired).toBe(true);
    expect(second.ok && second.value.acquired).toBe(false);

    const held = await runLeaseHolder(db);
    expect(held.ok && held.value?.holder).toBe('a');
  });

  it('frees the row on release, and only for the holder that took it', async () => {
    await acquireRunLease(db, { holder: 'a', now: NOW, ttlMs: 60_000 });

    const wrong = await releaseRunLease(db, { holder: 'b' });
    expect(wrong.ok && wrong.value.released).toBe(false);
    expect((await runLeaseHolder(db)).ok && true).toBe(true);

    const right = await releaseRunLease(db, { holder: 'a' });
    expect(right.ok && right.value.released).toBe(true);
    expect((await runLeaseHolder(db)).ok).toBe(true);

    const next = await acquireRunLease(db, { holder: 'b', now: NOW, ttlMs: 60_000 });
    expect(next.ok && next.value.acquired).toBe(true);
  });

  it('takes over a lease whose time has run out, so a crash costs one TTL', async () => {
    await acquireRunLease(db, { holder: 'crashed', now: NOW, ttlMs: 60_000 });

    const tooSoon = await acquireRunLease(db, { holder: 'early', now: new Date(NOW.getTime() + 59_999), ttlMs: 60_000 });
    expect(tooSoon.ok && tooSoon.value.acquired).toBe(false);

    const takeover = await acquireRunLease(db, {
      holder: 'next',
      now: new Date(NOW.getTime() + 60_001),
      ttlMs: 60_000,
    });
    expect(takeover.ok && takeover.value.acquired).toBe(true);

    const held = await runLeaseHolder(db);
    expect(held.ok && held.value?.holder).toBe('next');
  });
});
