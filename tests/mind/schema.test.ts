/**
 * The five tables, at the database's own level (u3-mind, plan Step 4).
 *
 * What a table promises is a constraint, not a convention: one reading per week,
 * one playbook row per (pattern, kind), one stop-loss row, and an evidence array
 * that comes back as an array.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { closeTestDb, freshDb, openTestDb } from '../setup';
import type { Db } from '../../src/db/client';
import { planChanges, playbookEntries, runs, stopLossStates, weeklyAnalyses } from '../../src/db/schema';
import { ensureStopLoss, finishRun, insertRun, saveAnalysis, upsertPlaybookEntry } from '../../src/foundation/mind/store';
import { analysisWrite, NOW, playbookWrite, settings } from './helpers';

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

describe('weekly_analysis — one reading per week', () => {
  it('keeps one row when the same week is read twice', async () => {
    await saveAnalysis(db, analysisWrite({ salesCount: 1 }));
    await saveAnalysis(db, analysisWrite({ salesCount: 4 }));

    const rows = await db.select().from(weeklyAnalyses).where(eq(weeklyAnalyses.weekStart, '2026-11-30'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.salesCount).toBe(4);
  });

  it('refuses a second raw insert for a week that already has a reading', async () => {
    await saveAnalysis(db, analysisWrite());
    await expect(db.insert(weeklyAnalyses).values(analysisWrite())).rejects.toThrow();
  });

  it('lets a second, different week exist', async () => {
    await saveAnalysis(db, analysisWrite());
    await saveAnalysis(db, analysisWrite({ weekStart: '2026-11-23', weekEnd: '2026-11-29' }));
    expect(await db.select().from(weeklyAnalyses)).toHaveLength(2);
  });
});

describe('playbook_entry — the evidence is data, and a pattern is one row', () => {
  it('brings the evidence refs back as an array', async () => {
    await upsertPlaybookEntry(db, playbookWrite({ evidencePostRefs: ['post-12', 'post-9', 'post-4'] }));
    const [row] = await db.select().from(playbookEntries);
    expect(Array.isArray(row?.evidencePostRefs)).toBe(true);
    expect(row?.evidencePostRefs).toEqual(['post-12', 'post-9', 'post-4']);
  });

  it('keeps one row per pattern and kind, and updates it', async () => {
    await upsertPlaybookEntry(db, playbookWrite({ uses: 3 }));
    await upsertPlaybookEntry(db, playbookWrite({ uses: 7, wins: 4, confidence: 'strong' }));

    const rows = await db.select().from(playbookEntries);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.uses).toBe(7);
    expect(rows[0]?.confidence).toBe('strong');
  });

  it('allows the same pattern under a different kind', async () => {
    await upsertPlaybookEntry(db, playbookWrite({ kind: 'topic' }));
    await upsertPlaybookEntry(db, playbookWrite({ kind: 'format' }));
    expect(await db.select().from(playbookEntries)).toHaveLength(2);
  });

  it('keeps a retired entry rather than deleting it (BR4.4)', async () => {
    await upsertPlaybookEntry(db, playbookWrite({ retiredAt: NOW }));
    const [row] = await db.select().from(playbookEntries);
    expect(row?.retiredAt).toEqual(NOW);
  });
});

describe('stop_loss_state — one row, ever', () => {
  it('creates the single row once, however often it is read', async () => {
    await ensureStopLoss(db, NOW);
    await ensureStopLoss(db, NOW);
    await ensureStopLoss(db, new Date(NOW.getTime() + 1_000));

    const rows = await db.select().from(stopLossStates);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.stopLossStateId).toBe('primary');
    expect(rows[0]?.consecutiveZeroSaleWeeks).toBe(0);
  });
});

describe('run — the record of one attempt', () => {
  it('starts `running` with every counter at zero and keeps what it is told', async () => {
    const inserted = await insertRun(db, { trigger: 'daily', startedAt: NOW });
    if (!inserted.ok) throw new Error('the run could not be inserted');

    expect(inserted.value.state).toBe('running');
    expect(inserted.value.tokensUsed).toBe(0);

    await finishRun(db, {
      runId: inserted.value.runId,
      state: 'produced',
      finishedAt: NOW,
      angle: 'the topic #invoices',
      angleBasis: 'playbook entry: the topic #invoices',
      tokensUsed: 1_200,
      postDrafts: 1,
      replyDrafts: 2,
      listingDrafts: 0,
      refusedDrafts: 1,
      note: null,
    });

    const [row] = await db.select().from(runs).where(eq(runs.runId, inserted.value.runId));
    expect(row?.state).toBe('produced');
    expect(row?.tokensUsed).toBe(1_200);
    expect(row?.refusedDrafts).toBe(1);
  });
});

describe('plan_change — the proposal belongs to a reading', () => {
  it('is removed with its reading, and never on its own', async () => {
    const analysis = await saveAnalysis(db, analysisWrite());
    if (!analysis.ok) throw new Error('the reading could not be saved');

    await db.insert(planChanges).values({
      analysisId: analysis.value.analysisId,
      weakestGate: 'clicks',
      chosen: 'Put the link’s promise in the first line',
      expectedEffect: 'clicks above 20 in 100 next week',
      baselineSalesCount: 4,
      baselineGateValue: 0.2,
    });

    expect(await db.select().from(planChanges)).toHaveLength(1);
    await db.delete(weeklyAnalyses).where(eq(weeklyAnalyses.analysisId, analysis.value.analysisId));
    expect(await db.select().from(planChanges)).toHaveLength(0);
  });
});

describe('the settings row the run reads', () => {
  it('carries the seeded cap and is not paused', async () => {
    const row = await settings(db);
    expect(row.dailyTokenCap).toBe(4_000);
    expect(row.paused).toBe(false);
  });
});
