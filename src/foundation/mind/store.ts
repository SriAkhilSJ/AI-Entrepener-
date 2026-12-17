/**
 * The store for this unit's five tables (u3-mind): `Run`, `PlaybookEntry`,
 * `WeeklyAnalysis`, `PlanChange` and `StopLossState`.
 *
 * Reads and writes only. Every decision — may a run start, which gate is
 * weakest, does the counter fire — belongs to `run.ts`, `weekly.ts`,
 * `playbook.ts` and `stopLoss.ts`. Keeping that line sharp is what lets each
 * rule be tested on its own.
 *
 * Nothing here writes a u1 table. The pause is u1's `workspace_settings.paused`,
 * written through C18 only.
 */

import { and, asc, desc, eq, isNull, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  planChanges,
  playbookEntries,
  runLeases,
  runs,
  stopLossStates,
  weeklyAnalyses,
  type ChangeOutcomeValue,
  type FunnelGate,
  type PlanChangeRow,
  type PlanChangeStateValue,
  type PlaybookConfidenceValue,
  type PlaybookEntryRow,
  type PlaybookKindValue,
  type RunLeaseRow,
  type RunRow,
  type RunStateValue,
  type RunTriggerValue,
  type StopLossStateRow,
  type WeeklyAnalysisRow,
} from '../../db/schema';
import { failWith, ok, type Result } from '../../shared/result';

const DB_FAIL = 'The AI’s record could not be saved. Try again in a moment.';

/* -------------------------------------------------------------------------- *
 * Runs
 * -------------------------------------------------------------------------- */

export async function insertRun(
  db: Db,
  input: { trigger: RunTriggerValue; startedAt: Date },
): Promise<Result<RunRow>> {
  try {
    const [row] = await db
      .insert(runs)
      .values({ trigger: input.trigger, startedAt: input.startedAt, state: 'running' })
      .returning();
    if (!row) return failWith('DB_UNAVAILABLE', DB_FAIL, true);
    return ok(row);
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

export type RunRecord = {
  runId: string;
  state: RunStateValue;
  finishedAt: Date;
  angle: string | null;
  angleBasis: string | null;
  tokensUsed: number;
  postDrafts: number;
  replyDrafts: number;
  listingDrafts: number;
  refusedDrafts: number;
  note: string | null;
};

export async function finishRun(db: Db, input: RunRecord): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(runs)
      .set({
        state: input.state,
        finishedAt: input.finishedAt,
        angle: input.angle,
        angleBasis: input.angleBasis,
        tokensUsed: input.tokensUsed,
        postDrafts: input.postDrafts,
        replyDrafts: input.replyDrafts,
        listingDrafts: input.listingDrafts,
        refusedDrafts: input.refusedDrafts,
        note: input.note,
      })
      .where(eq(runs.runId, input.runId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

/** The newest run of any state, used as the fact cursor and by the screen. */
export async function latestRun(db: Db): Promise<Result<RunRow | null>> {
  try {
    const [row] = await db.select().from(runs).orderBy(desc(runs.startedAt)).limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The run history could not be read.', true);
  }
}

/** A run that already started at or after `since` — the once-a-day guard. */
export async function runStartedSince(
  db: Db,
  since: Date,
  states: readonly RunStateValue[] = ['running', 'produced', 'nothing', 'defect', 'failed'],
): Promise<Result<RunRow | null>> {
  try {
    const rows = await db
      .select()
      .from(runs)
      .where(sql`${runs.startedAt} >= ${since}`)
      .orderBy(desc(runs.startedAt));
    const row = rows.find((candidate) => (states as readonly string[]).includes(candidate.state));
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The run history could not be read.', true);
  }
}

/** One missed entry per day (BR1.3): the day's key is the IST date. */
export async function missedRunSince(db: Db, since: Date): Promise<Result<RunRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(runs)
      .where(and(eq(runs.state, 'missed'), sql`${runs.startedAt} >= ${since}`))
      .orderBy(desc(runs.startedAt))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The run history could not be read.', true);
  }
}

export async function recentRuns(db: Db, limit = 10): Promise<Result<RunRow[]>> {
  try {
    const rows = await db.select().from(runs).orderBy(desc(runs.startedAt)).limit(limit);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The run history could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Playbook
 * -------------------------------------------------------------------------- */

export async function listPlaybook(
  db: Db,
  options: { activeOnly?: boolean } = {},
): Promise<Result<PlaybookEntryRow[]>> {
  try {
    const rows = await db
      .select()
      .from(playbookEntries)
      .where(options.activeOnly === true ? isNull(playbookEntries.retiredAt) : undefined)
      .orderBy(desc(playbookEntries.wins), desc(playbookEntries.uses));
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The playbook could not be read.', true);
  }
}

export type PlaybookWrite = {
  pattern: string;
  kind: PlaybookKindValue;
  evidencePostRefs: string[];
  evidenceSummary: string;
  confidence: PlaybookConfidenceValue;
  uses: number;
  wins: number;
  firstSeenAt: Date;
  lastUsedAt: Date | null;
  retiredAt: Date | null;
};

/** One row per (pattern, kind); a re-evidenced pattern updates rather than duplicates. */
export async function upsertPlaybookEntry(db: Db, input: PlaybookWrite): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .insert(playbookEntries)
      .values({
        pattern: input.pattern,
        kind: input.kind,
        evidencePostRefs: input.evidencePostRefs,
        evidenceSummary: input.evidenceSummary,
        confidence: input.confidence,
        uses: input.uses,
        wins: input.wins,
        firstSeenAt: input.firstSeenAt,
        lastUsedAt: input.lastUsedAt,
        retiredAt: input.retiredAt,
      })
      .onConflictDoUpdate({
        target: [playbookEntries.pattern, playbookEntries.kind],
        set: {
          evidencePostRefs: input.evidencePostRefs,
          evidenceSummary: input.evidenceSummary,
          confidence: input.confidence,
          uses: input.uses,
          wins: input.wins,
          lastUsedAt: input.lastUsedAt,
          retiredAt: input.retiredAt,
        },
      });
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The playbook could not be saved.', true);
  }
}

export async function getPlaybookEntry(db: Db, playbookEntryId: string): Promise<Result<PlaybookEntryRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(playbookEntries)
      .where(eq(playbookEntries.playbookEntryId, playbookEntryId))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The playbook could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Weekly analyses
 * -------------------------------------------------------------------------- */

export type AnalysisWrite = {
  weekStart: string;
  weekEnd: string;
  salesCount: number;
  revenuePaise: number;
  clicks: number;
  visits: number;
  reach: number;
  engagement: number;
  weakestGate: FunnelGate;
  gateNumbers: string;
  perPost: { postRef: string; views: number; clicks: number }[];
  sentence: string;
  comparedToAnalysisId: string | null;
  createdAt: Date;
};

/** Keyed by `weekStart`: a second run for the same week updates, never duplicates. */
export async function saveAnalysis(db: Db, input: AnalysisWrite): Promise<Result<WeeklyAnalysisRow>> {
  try {
    const [row] = await db
      .insert(weeklyAnalyses)
      .values(input)
      .onConflictDoUpdate({
        target: weeklyAnalyses.weekStart,
        set: {
          weekEnd: input.weekEnd,
          salesCount: input.salesCount,
          revenuePaise: input.revenuePaise,
          clicks: input.clicks,
          visits: input.visits,
          reach: input.reach,
          engagement: input.engagement,
          weakestGate: input.weakestGate,
          gateNumbers: input.gateNumbers,
          perPost: input.perPost,
          sentence: input.sentence,
          comparedToAnalysisId: input.comparedToAnalysisId,
        },
      })
      .returning();
    if (!row) return failWith('DB_UNAVAILABLE', DB_FAIL, true);
    return ok(row);
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

export async function analysisForWeek(db: Db, weekStart: string): Promise<Result<WeeklyAnalysisRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(weeklyAnalyses)
      .where(eq(weeklyAnalyses.weekStart, weekStart))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The weekly reading could not be read.', true);
  }
}

export async function latestAnalysisRow(db: Db): Promise<Result<WeeklyAnalysisRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(weeklyAnalyses)
      .orderBy(desc(weeklyAnalyses.weekStart))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The weekly reading could not be read.', true);
  }
}

/** Previous weeks, oldest first — the baseline for "its own best previous week". */
export async function analysesBefore(db: Db, weekStart: string, limit = 52): Promise<Result<WeeklyAnalysisRow[]>> {
  try {
    const rows = await db
      .select()
      .from(weeklyAnalyses)
      .where(sql`${weeklyAnalyses.weekStart} < ${weekStart}`)
      .orderBy(asc(weeklyAnalyses.weekStart))
      .limit(limit);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'Earlier weeks could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Plan changes
 * -------------------------------------------------------------------------- */

export type PlanChangeWrite = {
  analysisId: string;
  queueItemId: string | null;
  weakestGate: FunnelGate;
  options: { option: string; why: string }[];
  chosen: string;
  expectedEffect: string;
  baselineSalesCount: number;
  baselineGateValue: number;
};

export async function insertPlanChange(db: Db, input: PlanChangeWrite): Promise<Result<PlanChangeRow>> {
  try {
    const [row] = await db.insert(planChanges).values(input).returning();
    if (!row) return failWith('DB_UNAVAILABLE', DB_FAIL, true);
    return ok(row);
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

export async function attachQueueItem(
  db: Db,
  input: { planChangeId: string; queueItemId: string },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(planChanges)
      .set({ queueItemId: input.queueItemId })
      .where(eq(planChanges.planChangeId, input.planChangeId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

export async function getPlanChange(db: Db, planChangeId: string): Promise<Result<PlanChangeRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(planChanges)
      .where(eq(planChanges.planChangeId, planChangeId))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The proposed change could not be read.', true);
  }
}

export async function planChangeForAnalysis(
  db: Db,
  analysisId: string,
): Promise<Result<PlanChangeRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(planChanges)
      .where(eq(planChanges.analysisId, analysisId))
      .orderBy(desc(planChanges.planChangeId))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The proposed change could not be read.', true);
  }
}

/** The proposal waiting to be applied (or awaiting its outcome). */
export async function openPlanChange(db: Db): Promise<Result<PlanChangeRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(planChanges)
      .where(notInArray(planChanges.state, ['reverted', 'rejected']))
      .orderBy(desc(planChanges.planChangeId))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The proposed change could not be read.', true);
  }
}

/** The applied change whose effect the next analysis must measure (BR4.3). */
export async function unmeasuredAppliedChange(db: Db): Promise<Result<PlanChangeRow | null>> {
  try {
    const [row] = await db
      .select()
      .from(planChanges)
      .where(and(eq(planChanges.state, 'applied'), isNull(planChanges.outcomeMeasuredAt)))
      .orderBy(asc(planChanges.appliedAt))
      .limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The applied change could not be read.', true);
  }
}

export async function setPlanChangeState(
  db: Db,
  input: { planChangeId: string; state: PlanChangeStateValue; appliedAt?: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(planChanges)
      .set({ state: input.state, ...(input.appliedAt === undefined ? {} : { appliedAt: input.appliedAt }) })
      .where(eq(planChanges.planChangeId, input.planChangeId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

export async function measurePlanChange(
  db: Db,
  input: { planChangeId: string; outcome: ChangeOutcomeValue; measuredAt: Date },
): Promise<Result<{ changed: boolean }>> {
  try {
    await db
      .update(planChanges)
      .set({ outcome: input.outcome, outcomeMeasuredAt: input.measuredAt })
      .where(eq(planChanges.planChangeId, input.planChangeId));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

export async function latestPlanChanges(db: Db, limit = 5): Promise<Result<PlanChangeRow[]>> {
  try {
    const rows = await db
      .select()
      .from(planChanges)
      .orderBy(desc(planChanges.planChangeId))
      .limit(limit);
    return ok(rows);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The proposed changes could not be read.', true);
  }
}

/* -------------------------------------------------------------------------- *
 * Stop-loss
 * -------------------------------------------------------------------------- */

/** The single row; created on first read so a fresh database is usable. */
export async function ensureStopLoss(db: Db, now: Date): Promise<Result<StopLossStateRow>> {
  try {
    const [existing] = await db.select().from(stopLossStates).limit(1);
    if (existing) return ok(existing);
    const [created] = await db
      .insert(stopLossStates)
      .values({ stopLossStateId: 'primary', consecutiveZeroSaleWeeks: 0, updatedAt: now })
      .onConflictDoNothing({ target: stopLossStates.stopLossStateId })
      .returning();
    if (created) return ok(created);
    const [again] = await db.select().from(stopLossStates).limit(1);
    if (!again) return failWith('DB_UNAVAILABLE', DB_FAIL, true);
    return ok(again);
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

export async function saveStopLoss(
  db: Db,
  input: {
    consecutiveZeroSaleWeeks: number;
    firedAt: Date | null;
    reason: string | null;
    lastCountedWeekStart: string | null;
    updatedAt: Date;
  },
): Promise<Result<{ changed: boolean }>> {
  try {
    await ensureStopLoss(db, input.updatedAt);
    await db
      .update(stopLossStates)
      .set({
        consecutiveZeroSaleWeeks: input.consecutiveZeroSaleWeeks,
        firedAt: input.firedAt,
        reason: input.reason,
        lastCountedWeekStart: input.lastCountedWeekStart,
        updatedAt: input.updatedAt,
      })
      .where(eq(stopLossStates.stopLossStateId, 'primary'));
    return ok({ changed: true });
  } catch {
    return failWith('DB_UNAVAILABLE', DB_FAIL, true);
  }
}

/* -------------------------------------------------------------------------- *
 * The run lease
 * -------------------------------------------------------------------------- */

export const RUN_LEASE_ID = 'primary';

/**
 * Take the run lock, or find it taken. One statement does both: the insert that
 * creates the row, or an update that only applies once the row has **expired**, so
 * a crash costs one TTL rather than the run for ever. Two instances racing here
 * is the case this exists for: one gets a row back, the other gets none.
 */
export async function acquireRunLease(
  db: Db,
  input: { holder: string; now: Date; ttlMs: number },
): Promise<Result<{ acquired: boolean }>> {
  try {
    const expiresAt = new Date(input.now.getTime() + input.ttlMs);
    const [row] = await db
      .insert(runLeases)
      .values({ leaseId: RUN_LEASE_ID, holder: input.holder, acquiredAt: input.now, expiresAt })
      .onConflictDoUpdate({
        target: runLeases.leaseId,
        set: { holder: input.holder, acquiredAt: input.now, expiresAt },
        setWhere: sql`${runLeases.expiresAt} < ${input.now}`,
      })
      .returning({ holder: runLeases.holder });
    return ok({ acquired: row !== undefined && row.holder === input.holder });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The run could not be locked, so it did not start.', true);
  }
}

/** Drop the lease, but only the one this attempt holds. A stale holder cannot. */
export async function releaseRunLease(
  db: Db,
  input: { holder: string },
): Promise<Result<{ released: boolean }>> {
  try {
    const rows = await db
      .delete(runLeases)
      .where(and(eq(runLeases.leaseId, RUN_LEASE_ID), eq(runLeases.holder, input.holder)))
      .returning({ leaseId: runLeases.leaseId });
    return ok({ released: rows.length > 0 });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The run lock could not be released.', true);
  }
}

export async function runLeaseHolder(db: Db): Promise<Result<RunLeaseRow | null>> {
  try {
    const [row] = await db.select().from(runLeases).where(eq(runLeases.leaseId, RUN_LEASE_ID)).limit(1);
    return ok(row ?? null);
  } catch {
    return failWith('DB_UNAVAILABLE', 'The run lock could not be read.', true);
  }
}
