/**
 * POST /api/plan-change — the two choices on the paused screen, and the revert
 * (u3-mind, functional-spec §4, frontend-components.md).
 *
 * Three actions, and not one of them applies a change by itself:
 *
 *   - `revert`      **proposes** putting a losing change back. It creates one
 *                   `plan_change` item in u1's queue; the owner still approves it
 *                   like any other change, and u1 is the only writer of a queue
 *                   item's state.
 *   - `changeNiche` the documented way back from a stop-loss pause: the owner
 *                   types a new niche, u1 saves it, the pause lifts through C18,
 *                   and this unit's zero-sale counter goes back to zero — a new
 *                   niche is a new attempt with the same money.
 *   - `stop`        records the owner's one-line reason and **leaves the pause in
 *                   place**. Nothing is deleted and the history stays readable.
 *
 * There is no `resume` verb here and no hidden one: resuming is "change the
 * niche", which is why the screen shows exactly two choices.
 */

import { z } from 'zod';
import { openDb } from '@/db/client';
import { requireOwner } from '@/foundation/auth/guard';
import {
  assertSameOrigin,
  failureResponse,
  jsonResponse,
  readJson,
  sessionFromRequest,
} from '@/foundation/auth/request';
import { append } from '@/foundation/chronicle/append';
import { enqueue } from '@/foundation/queue/decide';
import { buildRevert } from '@/foundation/mind/weekly';
import { resetOnOwnerResume } from '@/foundation/mind/stopLoss';
import {
  attachQueueItem,
  getPlanChange,
  insertPlanChange,
  latestPlanChanges,
} from '@/foundation/mind/store';
import type { PlanChangeRow } from '@/db/schema';
import { pause, resume, setNiche } from '@/foundation/workspace/settings';
import { logger } from '@/shared/logger';

export const dynamic = 'force-dynamic';

export const MIND_ACTION_SENTENCES = {
  revertNotWorse: 'Only a change the numbers call worse can be put back.',
  revertProposed: 'The revert is in your queue, waiting for your approval. Nothing has changed yet.',
  nicheTooShort: 'Say the niche in a few words.',
  stopNeedsReason: 'One line on why you’re stopping keeps this honest.',
} as const;

export const planChangeActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('revert'), planChangeId: z.string().uuid().optional() }),
  z.object({ action: z.literal('changeNiche'), niche: z.string().min(1).max(200) }),
  z.object({ action: z.literal('stop'), reason: z.string().min(1).max(300) }),
]);

/** The change a bare `revert` means: the most recent one measured as worse. */
async function changeToRevert(
  db: Awaited<ReturnType<typeof openDb>>,
  planChangeId: string | undefined,
): Promise<PlanChangeRow | null> {
  if (planChangeId !== undefined) {
    const row = await getPlanChange(db, planChangeId);
    return row.ok ? row.value : null;
  }
  const recent = await latestPlanChanges(db, 10);
  if (!recent.ok) return null;
  return recent.value.find((row) => row.outcome === 'worse') ?? null;
}

/**
 * A revert is its own `plan_change` row, so the losing change keeps its own
 * history and the revert can be measured next week like any other change. Asking
 * twice returns the row that is already waiting, never a second queue item.
 */
async function proposedRevert(
  db: Awaited<ReturnType<typeof openDb>>,
  change: PlanChangeRow,
): Promise<PlanChangeRow | null> {
  const recent = await latestPlanChanges(db, 50);
  if (!recent.ok) return null;
  return (
    recent.value.find(
      (row) =>
        row.analysisId === change.analysisId &&
        row.planChangeId !== change.planChangeId &&
        row.chosen === buildRevert(change).chosen &&
        row.state !== 'reverted' &&
        row.state !== 'rejected',
    ) ?? null
  );
}

export async function POST(request: Request): Promise<Response> {
  const origin = assertSameOrigin(request);
  if (!origin.ok) return failureResponse(origin.error, 403);

  const body = await readJson(request);
  if (!body.ok) return failureResponse(body.error, 400);

  const parsed = planChangeActionSchema.safeParse(body.value);
  if (!parsed.success) {
    return failureResponse(
      { code: 'INVALID_INPUT', message: 'That choice is not one this screen offers.', retryable: false },
      400,
    );
  }

  try {
    const db = await openDb();
    const now = new Date();
    const session = await sessionFromRequest(db, request, now);
    if (!session.ok) return failureResponse(session.error, 503);

    const owner = requireOwner(session.value, now);
    if (!owner.ok) return failureResponse(owner.error, 401);

    const action = parsed.data;

    switch (action.action) {
      case 'revert': {
        const change = await changeToRevert(db, action.planChangeId);
        if (change === null || change.outcome !== 'worse') {
          return failureResponse(
            { code: 'REFUSED', message: MIND_ACTION_SENTENCES.revertNotWorse, retryable: false },
            400,
          );
        }

        // One queue item per losing change: asking twice proposes once.
        const existing = await proposedRevert(db, change);
        if (existing !== null && existing.queueItemId !== null) {
          return jsonResponse({
            ok: true,
            queueItemId: existing.queueItemId,
            proposed: true,
            applied: false,
            message: MIND_ACTION_SENTENCES.revertProposed,
          });
        }

        const proposal = buildRevert(change);
        const created = await insertPlanChange(db, {
          analysisId: change.analysisId,
          queueItemId: null,
          weakestGate: change.weakestGate,
          options: proposal.options,
          chosen: proposal.chosen,
          expectedEffect: proposal.expectedEffect,
          baselineSalesCount: change.baselineSalesCount,
          baselineGateValue: change.baselineGateValue,
        });
        if (!created.ok) return failureResponse(created.error, 503);

        const queued = await enqueue(
          db,
          {
            kind: 'plan_change',
            body: proposal.chosen,
            reason: `The change was measured as worse than its own baseline of ${change.baselineSalesCount} sales. ${proposal.planChange.evidence}`,
            claims: [],
            planChange: proposal.planChange,
          },
          now,
        );
        if (!queued.ok) return failureResponse(queued.error, 400);

        await attachQueueItem(db, { planChangeId: created.value.planChangeId, queueItemId: queued.value.queueItemId });
        return jsonResponse({
          ok: true,
          queueItemId: queued.value.queueItemId,
          proposed: true,
          applied: false,
          message: MIND_ACTION_SENTENCES.revertProposed,
        });
      }

      case 'changeNiche': {
        const niche = action.niche.trim();
        if (niche.length < 3 || niche.length > 120) {
          return failureResponse(
            { code: 'INVALID_INPUT', message: MIND_ACTION_SENTENCES.nicheTooShort, retryable: false },
            400,
          );
        }

        // The niche first: a resume without a new niche is the same attempt again.
        const saved = await setNiche(db, { session: owner.value, niche, now });
        if (!saved.ok) return failureResponse(saved.error, 400);

        const lifted = await resume(db, { session: owner.value, now });
        if (!lifted.ok) return failureResponse(lifted.error, 401);

        const reset = await resetOnOwnerResume(db, now);
        if (!reset.ok) return failureResponse(reset.error, 503);

        return jsonResponse({
          ok: true,
          niche,
          resumed: true,
          counter: reset.value.counter,
        });
      }

      case 'stop': {
        const reason = action.reason.trim();
        if (reason === '') {
          return failureResponse(
            { code: 'INVALID_INPUT', message: MIND_ACTION_SENTENCES.stopNeedsReason, retryable: false },
            400,
          );
        }

        // The pause is already set; writing it again with the owner's reason is
        // how the screen keeps the decision rather than only the fact of it.
        const kept = await pause(db, { by: 'owner', reason, now });
        if (!kept.ok) return failureResponse(kept.error, 503);

        await append(db, { at: now, actor: 'owner', action: 'stopped', reason });
        return jsonResponse({ ok: true, paused: true, reason });
      }
    }
  } catch (error) {
    logger.error('plan_change.crashed', { error });
    return failureResponse(
      { code: 'DB_UNAVAILABLE', message: 'The database is not responding. Try again in a moment.', retryable: true },
      503,
    );
  }
}
