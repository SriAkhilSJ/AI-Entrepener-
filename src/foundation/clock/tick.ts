/**
 * The tick (functional-spec §5b, T2, T4).
 *
 * The order is the spec's, and it is not the order the database would prefer:
 *
 *   heartbeat → [expire → missed → stranded → run-missed → plan changes] →
 *   missed_run handler → startRun(04:00) → drainPendingTriggers →
 *   startPublish (readiness → C11 → beginAttempt → C1 → re-check → the platform
 *   call → C2) → startRead
 *
 * Because §5b puts two **external** calls (the run and the drain) between the
 * maintenance passes and the consume, the database work is two transactions, not
 * one: maintenance, then consumption. The guarantees `performance-design.md` asks
 * for still hold — the heartbeat is its own statement before either, the consume
 * is one atomic statement, and no external call is ever rolled back. Recorded as a
 * deviation in `code-summary.md`.
 *
 * While paused, maintenance still runs and no work does (P2, T4). An unreadable
 * pause state is treated as paused: the pause is the owner's stop-loss.
 */

import type { Db } from '../../db/client';
import { withTransaction } from '../../db/client';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { failWith, ok, type Failure, type Result } from '../../shared/result';
import { append, hasActionSince, recordHeartbeat } from '../chronicle/append';
import { check } from '../rules/check';
import { checkReadiness, databaseReadinessPorts, type ReadinessPorts } from '../queue/readiness';
import { applyPlanChanges, hold, recoverStranded, sweepExpired, sweepMissed } from '../queue/sweep';
import {
  beginAttempt,
  closeAttempt,
  peekDue,
  recheckAttempt,
  recordPublishResult,
  takeApproved,
  type ApprovedItem,
} from '../queue/take';
import { pauseState } from '../workspace/settings';
import { listPendingTriggers, drainPendingTriggers } from './pending';
import { callJob, hasJob, type Registry } from './registry';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function istParts(at: Date): { hour: number; minute: number; dateKey: string } {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  return {
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    dateKey: shifted.toISOString().slice(0, 10),
  };
}

/** Midnight IST, as an absolute instant. */
export function istDayStart(at: Date): Date {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  const midnightShifted = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(midnightShifted - IST_OFFSET_MS);
}

export type TickDeps = {
  db: Db;
  registry: Registry;
  now: Date;
  /** Replaced in tests; defaults to u1's own product/comment readers. */
  readiness?: ReadinessPorts;
  /** Replaced in tests to prove the pause fails closed. */
  readPause?: PauseReader;
};

/**
 * Reads the pause, and fails closed: the pause is the owner's stop-loss, so a
 * read that fails means "paused", never "carry on". Every reader in this file —
 * the tick, `startRun`, `triggerManufacture` — goes through this one function,
 * so no caller can quietly decide that a broken read means running.
 */
export type PauseReader = (db: Db) => Promise<Result<{ paused: boolean; reason: string | null }>>;

export async function isPaused(db: Db, readPause: PauseReader = pauseState): Promise<boolean> {
  const state = await readPause(db);
  return state.ok ? state.value.paused : true;
}

export type TickReport = {
  at: string;
  paused: boolean;
  heartbeatAt: string;
  expired: number;
  missed: number;
  recovered: number;
  runMissed: boolean;
  applied: number;
  runStarted: boolean;
  drained: number;
  pendingRemaining: number;
  published: number;
  held: number;
  notReady: number;
  readStarted: boolean;
};

/**
 * T3: no run started by 05:00 → exactly one activity line per day, and one call
 * to the `missed_run` handler. Runs inside the tick's transaction, so two ticks
 * at once cannot both write the line.
 */
export async function runMissedCheck(
  db: Db,
  now: Date,
): Promise<{ shouldRecord: boolean; failure?: Failure }> {
  const { hour } = istParts(now);
  if (hour < 5) return { shouldRecord: false };

  const dayStart = istDayStart(now);
  const started = await hasActionSince(db, 'run_started', dayStart);
  if (!started.ok) return { shouldRecord: false, failure: started.error };
  if (started.value) return { shouldRecord: false };

  const already = await hasActionSince(db, 'run_missed', dayStart);
  if (!already.ok) return { shouldRecord: false, failure: already.error };
  if (already.value) return { shouldRecord: false };

  await append(db, {
    at: now,
    actor: 'clock',
    action: 'run_missed',
    reason: 'The 04:00 run did not start by 05:00.',
  });
  return { shouldRecord: true };
}

type Collected = { item: ApprovedItem; attemptId: string };

/**
 * The text this item would actually publish (§7's publish moment): the body for
 * a post, reply or link, the caption for a listing (C11).
 */
export function publishTextOf(item: { kind: string; body: string; listing: { caption?: string } | null }): string {
  if (item.kind === 'listing') return item.listing?.caption ?? '';
  return item.body;
}

/**
 * §5b's `startPublish`, consume phase: readiness → handler present → **C11** →
 * beginAttempt → C1 → the duplicate-post re-check. Nothing is consumed for an
 * item the guardrail refuses; it is held with the rule that refused it and the
 * finding `check` wrote.
 */
async function takeDue(
  db: Db,
  deps: TickDeps,
  ports: ReadinessPorts,
): Promise<{ collected: Collected[]; held: number; notReady: number }> {
  const collected: Collected[] = [];
  let held = 0;
  let notReady = 0;

  const due = await peekDue(db, deps.now);
  if (!due.ok) return { collected, held, notReady: 1 };

  for (const item of due.value) {
    const readiness = await checkReadiness(
      {
        queueItemId: item.queueItemId,
        kind: item.kind,
        imageRef: item.imageRef,
        commentRef: item.commentRef,
        link: item.link,
      },
      ports,
    );
    if (!readiness.ok) {
      await hold(db, { queueItemId: item.queueItemId, reason: readiness.error.message, at: deps.now });
      held += 1;
      continue;
    }

    // No handler yet: the item keeps its approval and its time, untouched.
    if (!hasJob(deps.registry, 'publish')) {
      notReady += 1;
      continue;
    }

    // C11 at the publish moment, on the text that would actually go out. A
    // refusal is a hold naming the rule; the finding carries the plain reason.
    const verdict = await check(
      db,
      {
        text: publishTextOf({ kind: item.kind, body: item.body, listing: item.listing }),
        claims: item.claims,
        moment: 'publish',
        subjectRef: item.queueItemId,
      },
      { now: () => deps.now },
    );
    if (!verdict.ok) {
      await hold(db, {
        queueItemId: item.queueItemId,
        reason: `refused at publish: ${verdict.rule}`,
        at: deps.now,
      });
      held += 1;
      continue;
    }

    const attempt = await beginAttempt(db, item.queueItemId, deps.now);
    if (!attempt.ok) {
      notReady += 1;
      continue;
    }

    // C1 consumes the schedule; a refusal closes the attempt and consumes nothing.
    const taken = await takeApproved(db, { queueItemId: item.queueItemId, now: deps.now });
    if (!taken.ok || taken.value === null) {
      await closeAttempt(db, attempt.value.attemptId);
      continue;
    }

    // The duplicate-post guard, immediately before the platform call.
    const recheck = await recheckAttempt(db, {
      queueItemId: item.queueItemId,
      attemptId: attempt.value.attemptId,
    });
    if (!recheck.ok || !recheck.value.proceed) {
      await closeAttempt(db, attempt.value.attemptId);
      continue;
    }

    collected.push({ item: taken.value, attemptId: attempt.value.attemptId });
  }

  return { collected, held, notReady };
}

/** A handler that gave no answer: it may or may not have posted, so it is unknown. */
export const NO_ANSWER_FAILURE = {
  code: 'UNKNOWN_OUTCOME',
  message: 'The publish handler gave no answer, so we cannot tell whether it posted.',
  retryable: false,
} as const;

/**
 * One tick, in §5b's order:
 *
 *   heartbeat → [expire → missed → stranded → run-missed → plan changes] →
 *   missed_run handler → startRun(04:00) → drainPendingTriggers →
 *   startPublish (consume, then the platform call) → startRead
 *
 * Two transaction scopes for the database passes, because §5b puts the run and
 * the drain — both external — between the maintenance passes and the consume.
 * The heartbeat is its own statement before either; every external call runs
 * after the transaction that prepared it commits (see `code-summary.md`).
 */
export async function tick(deps: TickDeps): Promise<Result<TickReport>> {
  const { db, now } = deps;
  const readPause = deps.readPause ?? pauseState;

  // 1. Heartbeat first, in its own statement.
  const heartbeat = await recordHeartbeat(db, now);
  if (!heartbeat.ok) return heartbeat;

  // Fail closed: until the pause read says otherwise, treat the workspace as paused.
  let paused = true;
  let expired = 0;
  let missed = 0;
  let recovered = 0;
  let applied = 0;
  let runMissed = false;
  let runStarted = false;
  let readStarted = false;
  let collected: Collected[] = [];
  let heldCount = 0;
  let notReady = 0;

  try {
    // 2. The maintenance passes, one transaction.
    await withTransaction(db, async (tx) => {
      const handle = tx as unknown as Db;

      paused = await isPaused(handle, readPause);

      const expiredResult = await sweepExpired(handle, now);
      expired = expiredResult.ok ? expiredResult.value.expired : 0;

      const missedResult = await sweepMissed(handle, now);
      missed = missedResult.ok ? missedResult.value.missed : 0;

      const recoveredResult = await recoverStranded(handle, now);
      recovered = recoveredResult.ok ? recoveredResult.value.recovered : 0;

      const runCheck = await runMissedCheck(handle, now);
      runMissed = runCheck.shouldRecord;

      const appliedResult = await applyPlanChanges(handle, now);
      applied = appliedResult.ok ? appliedResult.value.applied : 0;

      if (!paused) {
        // The 04:00 run starts on the first tick of that hour, once a day. The
        // call itself happens after this transaction commits, before the drain.
        const { hour } = istParts(now);
        if (hour === 4) {
          const already = await hasActionSince(handle, 'run_started', istDayStart(now));
          runStarted = !(already.ok && already.value) && hasJob(deps.registry, 'run');
        }
      }
    });
  } catch {
    return failWith('DB_UNAVAILABLE', PLAIN_MESSAGES.DB_UNAVAILABLE, true);
  }

  // 3. External calls, in §5b's order, after the commit. Their failures are
  // recorded, never rolled back.
  if (runMissed) {
    // Where `checkRunMissed` sits: the mind unit records the Run; u1's line is
    // already written inside the transaction above.
    await callJob(deps.registry, 'missed_run', { at: now.toISOString() });
  }

  if (runStarted) {
    const started = await callJob(deps.registry, 'run', { trigger: 'daily', at: now.toISOString() });
    if (started.ok && started.value.ok) {
      await append(db, { at: now, actor: 'clock', action: 'run_started', reason: 'The 04:00 run started.' });
    } else {
      runStarted = false;
    }
  }

  const drain = await drainPendingTriggers(db, { registry: deps.registry, now, paused });

  // 4. startPublish's consume phase, its own transaction, after the drain.
  if (!paused) {
    try {
      await withTransaction(db, async (tx) => {
        const handle = tx as unknown as Db;
        // Ports are built on the transaction handle: PGlite is one connection,
        // so a read on the outer handle would wait for the open transaction.
        const ports = deps.readiness ?? databaseReadinessPorts(handle);
        const due = await takeDue(handle, deps, ports);
        collected = due.collected;
        heldCount = due.held;
        notReady = due.notReady;
      });
    } catch {
      return failWith('DB_UNAVAILABLE', PLAIN_MESSAGES.DB_UNAVAILABLE, true);
    }
  }

  // 5. The platform call, outside any transaction, then C2 inside the handler.
  let published = 0;
  for (const entry of collected) {
    published += 1;
    const result = await callJob(deps.registry, 'publish', {
      attemptId: entry.attemptId,
      item: entry.item,
      at: now.toISOString(),
    });

    // A handler that reported through C2 has already recorded its outcome; the
    // attempt is closed and this write is absorbed. A handler that threw, or
    // returned a failure without reporting, may have posted and not told us:
    // that is an unknown outcome, never a retry — a second post is worse than a
    // question the owner can answer in one tap.
    if (!result.ok || !result.value.ok) {
      await recordPublishResult(db, {
        queueItemId: entry.item.queueItemId,
        attemptId: entry.attemptId,
        ok: false,
        failure: { ...NO_ANSWER_FAILURE },
        at: now,
      });
    }
  }

  // 6. startRead, last.
  if (!paused) {
    const { minute } = istParts(now);
    if (minute < 5 && hasJob(deps.registry, 'read')) {
      const readResult = await callJob(deps.registry, 'read', { at: now.toISOString() });
      readStarted = readResult.ok;
    }
  }

  return ok({
    at: now.toISOString(),
    paused,
    heartbeatAt: heartbeat.value.at.toISOString(),
    expired,
    missed,
    recovered,
    runMissed,
    applied,
    runStarted,
    drained: drain.ok ? drain.value.drained : 0,
    pendingRemaining: drain.ok ? drain.value.remaining : 0,
    published,
    held: heldCount,
    notReady,
    readStarted,
  });
}

/**
 * §5b's `triggerManufacture`: one call to the registered handler, or a stored
 * trigger when there is no handler or the workspace is paused. "Paused" includes
 * "the pause could not be read" — a manufacture must never start because the
 * settings read failed.
 */
export async function triggerManufacture(
  db: Db,
  options: {
    registry: Registry;
    queueItemId: string;
    now: Date;
    payload?: Record<string, unknown>;
    readPause?: PauseReader;
  },
): Promise<Result<{ fired: boolean }>> {
  const paused = await isPaused(db, options.readPause);
  if (paused || !hasJob(options.registry, 'manufacture')) {
    return ok({ fired: false });
  }
  const result = await callJob(options.registry, 'manufacture', {
    queueItemId: options.queueItemId,
    ...options.payload,
  });
  return ok({ fired: result.ok && result.value.ok });
}

/** §5b's `startRun`, for the dashboard's Run now button (C8). */
export async function startRun(
  db: Db,
  options: { registry: Registry; trigger: string; now: Date; readPause?: PauseReader },
): Promise<Result<{ started: boolean }>> {
  // Fail closed: an unreadable pause state is a pause, so a run cannot start.
  if (await isPaused(db, options.readPause)) return ok({ started: false });
  const result = await callJob(options.registry, 'run', { trigger: options.trigger, at: options.now.toISOString() });
  if (!result.ok) return result;
  await append(db, {
    at: options.now,
    actor: 'clock',
    action: 'run_started',
    reason: options.trigger === 'on_demand' ? 'A run started on request.' : 'A run started.',
  });
  return ok({ started: result.value.ok });
}

/** §5b's `sweepMissed`/`sweepExpired` exposed for a manual pass. */
export async function maintenancePass(db: Db, now: Date): Promise<Result<{ expired: number; missed: number }>> {
  const expired = await sweepExpired(db, now);
  const missed = await sweepMissed(db, now);
  return ok({
    expired: expired.ok ? expired.value.expired : 0,
    missed: missed.ok ? missed.value.missed : 0,
  });
}

export { listPendingTriggers };
