/**
 * One run (u3-mind, functional-spec §2): pause → budget → facts → angle → drafts
 * → checks → queue → record.
 *
 * The order is the spec's, and every early stop is a **recorded** stop — a run
 * that did not start says why, in one sentence the owner reads. Nothing here
 * publishes, applies a plan change, or resumes anything: the run drafts into u1's
 * queue and reports into u1's chronicle, and that is all.
 *
 * The hard stop (50 minutes) is checked between drafts, not inside a model call,
 * because a call already has its own 45-second timeout (performance-design §1).
 */

import { randomUUID } from 'node:crypto';
import type { Db } from '../../db/client';
import { comments, usageFacts, type PlaybookEntryRow, type RunStateValue, type RunTriggerValue } from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { MODEL_NOT_CONFIGURED_SENTENCE, modelConfigOrNull } from '../../shared/env';
import { ok, type Result } from '../../shared/result';
import type { PlanChange as PlanChangePayload } from '../../shared/schemas';
import { planChangeSchema } from '../../shared/schemas';
import { createModelClient, MODEL_CALL_TIMEOUT_MS, type ModelClient } from './model/client';
import { buildPrompt } from './model/prompt';
import { parseModelAnswer, type ModelDraft } from './model/shapes';
import { chooseAngle } from './angle';
import {
  ESTIMATE_TOKENS_PER_RUN,
  checkDraft,
  createSourceChecker,
  queueDraft,
  trimToLimits,
  type DropReason,
} from './drafts';
import { renderImage, type ImageStore } from './image';
import { finishRun, insertRun, latestRun, listPlaybook, missedRunSince } from './store';
import { acquireRunLease, releaseRunLease } from './store';
import { produceWeeklyAnalysis, summariseFacts, weekBounds } from './weekly';
import { append } from '../chronicle/append';
import { approvedPlanChangesSince, factsSince } from '../facts/read';
import {
  LIFETIME_CAP_PAISE,
  dateKeyInIst,
  estimateCost,
  tokensUsedOn,
  usageSummary,
} from '../facts/fold';
import { ensureSettings, pauseState, type Settings } from '../workspace/settings';
import type { JobHandler } from '../clock/registry';

export const HARD_STOP_MS = 50 * 60 * 1000;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Only one run may be in flight **across instances**: the lease in the database. */
export type MindContext = {
  db: Db;
  now: Date;
  model: ModelClient;
  imageStore: ImageStore;
  allowlist: readonly string[];
  sourceFetch?: typeof fetch;
  resolveHost?: (host: string) => Promise<string>;
  /** Test seam for the 50-minute stop; production uses HARD_STOP_MS. */
  hardStopMs?: number;
};

export type RunOutcome = {
  started: boolean;
  runId: string | null;
  state: RunStateValue | null;
  note: string | null;
  queued: number;
  tokensUsed: number;
};

export const RUN_SENTENCES = {
  paused: 'The run did not start because the AI is paused. Nothing was drafted.',
  dailyCap: (cap: number) => `Today’s run did not start: its own estimate would pass the ${cap}-token daily cap.`,
  lifetimeCap:
    'The AI’s lifetime budget of Rs 500 is used up, so today’s run did not start. Your queue is unchanged.',
  lifetimeMidRun:
    'The AI’s lifetime budget of Rs 500 is used up, so today’s run stopped early and kept what it had queued.',
  nothing: 'Today’s run found nothing worth saying. The queue kept what it had.',
  nothingWhy: (why: string) => `Today’s run found nothing worth saying: ${why}`,
  defect: 'The AI produced more than it’s allowed to. I kept the first ones and dropped the rest.',
  overLimit: 'It also produced more than it’s allowed to, so I kept what fits and dropped the rest.',
  alreadyRunning: 'A run is already going.',
  hardStop: 'Today’s run took too long, so I stopped it. What it had already drafted is in your queue.',
  failed: (why: string) => `Today’s run couldn’t finish: ${why}. Your queue is unchanged.`,
  modelMissing: MODEL_NOT_CONFIGURED_SENTENCE,
} as const;

export function istDayStart(at: Date): Date {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  const midnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(midnight - IST_OFFSET_MS);
}

/**
 * The budget decision, pure and therefore testable to every branch. A run is
 * refused when its own estimate would pass either cap; after every call the same
 * check runs again, so a long run cannot walk past the cap (BR6.1).
 */
export function budgetRefusal(input: {
  usedTokensToday: number;
  dailyCap: number;
  lifetimePaise: number;
  estimateTokens?: number;
}): { code: 'DAILY_CAP' | 'LIFETIME_CAP'; sentence: string } | null {
  const estimateTokens = input.estimateTokens ?? ESTIMATE_TOKENS_PER_RUN;
  if (input.usedTokensToday + estimateTokens > input.dailyCap) {
    return { code: 'DAILY_CAP', sentence: RUN_SENTENCES.dailyCap(input.dailyCap) };
  }
  const estimatePaise = estimateCost(estimateTokens);
  if (input.lifetimePaise >= LIFETIME_CAP_PAISE - estimatePaise) {
    return { code: 'LIFETIME_CAP', sentence: RUN_SENTENCES.lifetimeCap };
  }
  return null;
}

function activitySentence(state: RunStateValue, counts: { posts: number; replies: number; listings: number }, note: string | null): string {
  if (state === 'produced') {
    const parts: string[] = [];
    if (counts.posts > 0) parts.push(`${counts.posts} ${counts.posts === 1 ? 'post' : 'posts'}`);
    if (counts.replies > 0) parts.push(`${counts.replies} ${counts.replies === 1 ? 'reply' : 'replies'}`);
    if (counts.listings > 0) parts.push(`${counts.listings} ${counts.listings === 1 ? 'listing' : 'listings'}`);
    return `Today’s run made ${parts.join(', ')}. Each one says why.`;
  }
  if (state === 'defect') return note ?? RUN_SENTENCES.defect;
  if (state === 'nothing') return note ?? RUN_SENTENCES.nothing;
  if (state === 'failed') return note ?? RUN_SENTENCES.failed('the model did not answer');
  return note ?? RUN_SENTENCES.nothing;
}

async function readingSettings(db: Db): Promise<Settings | null> {
  // `getSettings` needs an owner session; the run has none, so it reads the row
  // through the same ensure helper the tick uses and takes only what it needs.
  const row = await ensureSettings(db);
  if (!row.ok) return null;
  return {
    niche: row.value.niche,
    nicheChangedAt: row.value.nicheChangedAt,
    modelBaseUrl: row.value.modelBaseUrl,
    modelName: row.value.modelName,
    keyRef: row.value.keyRef,
    dailyTokenCap: row.value.dailyTokenCap,
    paused: row.value.paused,
    pausedBy: row.value.pausedBy,
    pausedReason: row.value.pausedReason,
  };
}

function approvedChangeOf(payload: unknown): { payload: PlanChangePayload; moreOf: string } | null {
  const parsed = planChangeSchema.safeParse(payload);
  return parsed.success ? { payload: parsed.data, moreOf: parsed.data.moreOf } : null;
}

async function dailyFacts(db: Db, now: Date) {
  const bounds = weekBounds(now);
  const since = new Date(now.getTime() - 7 * DAY_MS);
  const facts = await factsSince(db, since);
  return { bounds, facts };
}

function lastWeekOf(facts: Awaited<ReturnType<typeof factsSince>>, bounds: ReturnType<typeof weekBounds>) {
  if (!facts.ok) return { salesCount: 0, revenuePaise: 0, clicks: 0, reach: 0 };
  const counts = summariseFacts(facts.value, bounds);
  return { salesCount: counts.salesCount, revenuePaise: counts.revenuePaise, clicks: counts.clicks, reach: counts.reach };
}

/**
 * How long a run's lock lives if the process dies holding it. Longer than the
 * 50-minute hard stop plus the 45-second call, so a healthy run never loses it.
 */
export const RUN_LEASE_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * The run, with the lock that makes it one run **across instances** (repair
 * finding 4). A row in `run_lease` is the lock: the first caller creates it, a
 * second instance finds it live and skips without drafting or spending, and it is
 * deleted in `finally`. If a process dies, the lease expires and the next run
 * takes it over.
 */
export async function runOnce(context: MindContext, trigger: RunTriggerValue): Promise<Result<RunOutcome>> {
  const holder = randomUUID();
  const lease = await acquireRunLease(context.db, { holder, now: context.now, ttlMs: RUN_LEASE_TTL_MS });
  if (!lease.ok) return lease;

  if (!lease.value.acquired) {
    return ok({
      started: false,
      runId: null,
      state: null,
      note: RUN_SENTENCES.alreadyRunning,
      queued: 0,
      tokensUsed: 0,
    });
  }

  try {
    return await performRun(context, trigger);
  } finally {
    await releaseRunLease(context.db, { holder });
  }
}

async function performRun(context: MindContext, trigger: RunTriggerValue): Promise<Result<RunOutcome>> {
  const { db, now } = context;

  // 1. Refuse early if paused. The pause is u1's; an unreadable one fails closed.
  const pause = await pauseState(db);
  if (!pause.ok || pause.value.paused) {
    const recorded = await recordRefusal(db, now, trigger, RUN_SENTENCES.paused);
    return recorded;
  }

  // On Monday, the weekly read runs first. It may fire the stop-loss, and a
  // fired stop-loss must stop this run before a draft exists.
  const weekday = new Date(now.getTime() + IST_OFFSET_MS).getUTCDay();
  if (weekday === 1) {
    await produceWeeklyAnalysis({ db, now });
    const afterRead = await pauseState(db);
    if (!afterRead.ok || afterRead.value.paused) {
      return recordRefusal(db, now, trigger, RUN_SENTENCES.paused);
    }
  }

  // 2. Refuse early on budget — before any model call.
  const settings = await readingSettings(db);
  if (settings === null) {
    return recordRefusal(db, now, trigger, RUN_SENTENCES.failed(PLAIN_MESSAGES.DB_UNAVAILABLE));
  }
  const day = dateKeyInIst(now, 'day');
  const month = dateKeyInIst(now, 'month');
  const usedToday = await tokensUsedOn(db, day);
  const usage = await usageSummary(db, month);
  if (!usedToday.ok || !usage.ok) {
    return recordRefusal(db, now, trigger, RUN_SENTENCES.failed(PLAIN_MESSAGES.DB_UNAVAILABLE));
  }
  const budget = budgetRefusal({
    usedTokensToday: usedToday.value,
    dailyCap: settings.dailyTokenCap,
    lifetimePaise: usage.value.lifetimeCost,
  });
  if (budget !== null) {
    return recordRefusal(db, now, trigger, budget.sentence);
  }

  // 3. The run row, now that it is really starting.
  const inserted = await insertRun(db, { trigger, startedAt: now });
  if (!inserted.ok) return inserted;
  const runId = inserted.value.runId;

  let tokensUsed = 0;

  const recordUsage = async (tokensIn: number, tokensOut: number): Promise<void> => {
    tokensUsed += tokensIn + tokensOut;
    // C22: one fact per call. A failed call is an attempt at zero tokens, not a
    // bill (BR6.2).
    await db.insert(usageFacts).values({
      eventId: randomUUID(),
      at: now,
      tokensIn,
      tokensOut,
      runId,
    });
  };

  const startedWall = Date.now();
  const hardStopMs = context.hardStopMs ?? HARD_STOP_MS;

  const finish = async (
    state: RunStateValue,
    note: string | null,
    counts: { posts: number; replies: number; listings: number; refused: number },
    angle: { sentence: string; basisLabel: string } | null,
  ): Promise<Result<RunOutcome>> => {
    const recorded = await finishRun(db, {
      runId,
      state,
      finishedAt: now,
      angle: angle?.sentence ?? null,
      angleBasis: angle?.basisLabel ?? null,
      tokensUsed,
      postDrafts: counts.posts,
      replyDrafts: counts.replies,
      listingDrafts: counts.listings,
      refusedDrafts: counts.refused,
      note,
    });
    if (!recorded.ok) return recorded;
    await append(db, {
      at: now,
      actor: 'ai',
      action: state === 'produced' ? 'run_produced' : state === 'nothing' ? 'run_nothing' : state === 'defect' ? 'run_defect' : 'run_failed',
      runId,
      reason: activitySentence(state, counts, note),
    });
    return ok({ started: true, runId, state, note, queued: counts.posts + counts.replies + counts.listings, tokensUsed });
  };

  // 4. Facts, playbook and the approved change.
  const { bounds, facts } = await dailyFacts(db, now);
  const playbook = await listPlaybook(db, { activeOnly: true });
  const previousRun = await latestRun(db);
  const since = previousRun.ok && previousRun.value !== null ? previousRun.value.startedAt : new Date(now.getTime() - 7 * DAY_MS);
  const approved = await approvedPlanChangesSince(db, since);
  let planChange: { payload: PlanChangePayload; moreOf: string } | null = null;
  if (approved.ok && approved.value.changes.length > 0) {
    const latest = approved.value.changes[approved.value.changes.length - 1]!;
    planChange = approvedChangeOf(latest.planChange);
  }

  const comments =
    facts.ok
      ? facts.value.comments.map((comment) => ({ commentId: comment.commentId, author: comment.author, body: comment.body }))
      : [];

  // 5. One angle.
  const playbookRows: PlaybookEntryRow[] = playbook.ok ? playbook.value : [];
  const angle = chooseAngle({
    playbook: playbookRows,
    comments,
    planChange: planChange === null ? null : planChange.payload,
  });

  // 6. Draft: one call.
  const prompt = buildPrompt({
    niche: settings.niche,
    today: dateKeyInIst(now, 'day'),
    playbook: playbookRows.map((entry) => ({
      pattern: entry.pattern,
      confidence: entry.confidence,
      evidenceSummary: entry.evidenceSummary,
    })),
    lastWeek: lastWeekOf(facts, bounds),
    comments,
    planChange: planChange === null ? null : planChange.payload,
    angle: { sentence: angle.sentence, basis: angle.basisLabel },
    allowlist: [...context.allowlist],
    limits: { posts: 3, replies: 5, listings: 1 },
  });

  const answer = await context.model.complete(prompt);
  if (!answer.ok) {
    await recordUsage(0, 0);
    if (answer.error.code === 'MODEL_NOT_CONFIGURED') {
      await finishRun(db, {
        runId,
        state: 'failed',
        finishedAt: now,
        angle: angle.sentence,
        angleBasis: angle.basisLabel,
        tokensUsed,
        postDrafts: 0,
        replyDrafts: 0,
        listingDrafts: 0,
        refusedDrafts: 0,
        note: RUN_SENTENCES.modelMissing,
      });
      await append(db, { at: now, actor: 'ai', action: 'run_failed', runId, reason: RUN_SENTENCES.modelMissing });
      return ok({ started: true, runId, state: 'failed', note: RUN_SENTENCES.modelMissing, queued: 0, tokensUsed });
    }
    const note = RUN_SENTENCES.failed(answer.error.message);
    return finish('failed', note, { posts: 0, replies: 0, listings: 0, refused: 0 }, angle);
  }
  await recordUsage(answer.value.tokensIn, answer.value.tokensOut);

  // 7. Parse. Nonsense or an empty answer is `nothing`, never `failed` (§7).
  const parsed = parseModelAnswer(answer.value.text);
  if (parsed === null || parsed.drafts.length === 0) {
    const note = parsed?.note !== undefined && parsed.note.trim() !== '' ? RUN_SENTENCES.nothingWhy(parsed.note.trim()) : RUN_SENTENCES.nothing;
    return finish('nothing', note, { posts: 0, replies: 0, listings: 0, refused: 0 }, angle);
  }

  // 8. After every call, the caps are re-checked (BR6.1).
  const usageAfter = await usageSummary(db, month);
  const usedTodayAfter = await tokensUsedOn(db, day);
  if (usageAfter.ok && usedTodayAfter.ok) {
    const after = budgetRefusal({
      usedTokensToday: usedTodayAfter.value,
      dailyCap: settings.dailyTokenCap,
      lifetimePaise: usageAfter.value.lifetimeCost,
    });
    if (after !== null) {
      // The drafts already produced are still worth queueing — but through the
      // limits, on this path as on every other (BR1.1, repair finding 2), and an
      // excess here is a defect rather than a plain failure.
      const trimmedAfter = trimToLimits(parsed.drafts);
      const counts = await queueDrafts(trimmedAfter.kept, context, angle, () => Date.now() - startedWall > hardStopMs);
      const budgetNote = after.code === 'LIFETIME_CAP' ? RUN_SENTENCES.lifetimeMidRun : after.sentence;
      const note = trimmedAfter.excess > 0 ? `${budgetNote} ${RUN_SENTENCES.overLimit}` : budgetNote;
      return finish(
        trimmedAfter.excess > 0 ? 'defect' : 'failed',
        note,
        { posts: counts.posts, replies: counts.replies, listings: counts.listings, refused: counts.refused },
        angle,
      );
    }
  }

  // 9. Trim to the limits, then check and queue one at a time.
  const trimmed = trimToLimits(parsed.drafts);
  const counts = await queueDrafts(trimmed.kept, context, angle, () => Date.now() - startedWall > hardStopMs);

  if (counts.hardStopped) {
    return finish('failed', RUN_SENTENCES.hardStop, counts, angle);
  }
  if (trimmed.excess > 0) {
    return finish('defect', RUN_SENTENCES.defect, counts, angle);
  }
  if (counts.posts + counts.replies + counts.listings === 0) {
    return finish('nothing', RUN_SENTENCES.nothing, counts, angle);
  }
  return finish('produced', null, counts, angle);
}

type QueueCounts = { posts: number; replies: number; listings: number; refused: number; hardStopped: boolean };

async function queueDrafts(
  drafts: readonly ModelDraft[],
  context: MindContext,
  angle: ReturnType<typeof chooseAngle>,
  isOverHardStop: () => boolean,
): Promise<QueueCounts> {
  const counts: QueueCounts = { posts: 0, replies: 0, listings: 0, refused: 0, hardStopped: false };
  const commentIds = await commentIdsFor(context.db);
  const checkSource = createSourceChecker({
    allowlist: context.allowlist,
    ...(context.sourceFetch === undefined ? {} : { fetchImpl: context.sourceFetch }),
    ...(context.resolveHost === undefined ? {} : { resolveHost: context.resolveHost }),
  });

  for (const draft of drafts) {
    if (isOverHardStop()) {
      counts.hardStopped = true;
      break;
    }

    const checked = await checkDraft(draft, { db: context.db, now: context.now, commentIds, checkSource });
    if (!checked.ok) {
      counts.refused += 1;
      await recordDrop(context.db, context.now, checked.error);
      continue;
    }

    const queued = await queueDraft(checked.value, {
      db: context.db,
      now: context.now,
      basis: angle.basis,
      renderFor: async (target) => {
        const brief = target.kind === 'post' ? target.imageBrief : target.kind === 'listing' ? target.imageBrief : '';
        return renderImage(brief, { store: context.imageStore });
      },
    });

    if ('dropped' in queued) {
      counts.refused += 1;
      await recordDrop(context.db, context.now, queued.dropped);
      continue;
    }

    if (queued.queued.kind === 'post') counts.posts += 1;
    else if (queued.queued.kind === 'reply') counts.replies += 1;
    else if (queued.queued.kind === 'listing') counts.listings += 1;
  }

  return counts;
}

async function commentIdsFor(db: Db): Promise<string[]> {
  const rows = await db.select({ commentId: comments.commentId }).from(comments);
  return rows.map((row) => row.commentId);
}

/** One line for a refusal that is the owner's to know about; a count for the rest. */
async function recordDrop(db: Db, now: Date, drop: DropReason): Promise<void> {
  if (drop.code === 'PROHIBITED' || drop.code === 'MISSING_SOURCE') {
    await append(db, { at: now, actor: 'ai', action: 'draft_refused', reason: drop.sentence });
  }
}

async function recordRefusal(db: Db, now: Date, trigger: RunTriggerValue, note: string): Promise<Result<RunOutcome>> {
  const inserted = await insertRun(db, { trigger, startedAt: now });
  if (!inserted.ok) return inserted;
  await finishRun(db, {
    runId: inserted.value.runId,
    state: 'nothing',
    finishedAt: now,
    angle: null,
    angleBasis: null,
    tokensUsed: 0,
    postDrafts: 0,
    replyDrafts: 0,
    listingDrafts: 0,
    refusedDrafts: 0,
    note,
  });
  await append(db, { at: now, actor: 'ai', action: 'run_refused', runId: inserted.value.runId, reason: note });
  return ok({ started: false, runId: inserted.value.runId, state: 'nothing', note, queued: 0, tokensUsed: 0 });
}

/** The clock's `run` handler (C10). */
export function createRunHandler(options: {
  openDb: () => Promise<Db>;
  context: (db: Db, at: Date) => MindContext;
}): JobHandler {
  return async (payload) => {
    const at = typeof payload.at === 'string' ? new Date(payload.at) : new Date();
    const trigger: RunTriggerValue =
      payload.trigger === 'manual' || payload.trigger === 'catch_up' ? payload.trigger : 'daily';
    const db = await options.openDb();
    const result = await runOnce(options.context(db, at), trigger);
    if (!result.ok) return result;
    return ok({
      ok: result.value.state === 'produced' || result.value.state === 'nothing' || result.value.state === 'defect',
    });
  };
}

/**
 * The `missed_run` handler (functional-spec §2.4): one `Run` row with state
 * `missed` and one sentence, once a day. u1 already wrote the activity line
 * before calling this, so this handler writes no line of its own.
 */
export function createMissedRunHandler(options: { openDb: () => Promise<Db> }) {
  return async (payload: Record<string, unknown>): Promise<Result<{ ok: boolean }>> => {
    const db = await options.openDb();
    const at = typeof payload.at === 'string' ? new Date(payload.at) : new Date();
    const dayStart = istDayStart(at);
    const existing = await missedRunSince(db, dayStart);
    if (!existing.ok) return existing;
    if (existing.value !== null) return ok({ ok: true });

    const inserted = await insertRun(db, { trigger: 'daily', startedAt: at });
    if (!inserted.ok) return inserted;
    await finishRun(db, {
      runId: inserted.value.runId,
      state: 'missed',
      finishedAt: at,
      angle: null,
      angleBasis: null,
      tokensUsed: 0,
      postDrafts: 0,
      replyDrafts: 0,
      listingDrafts: 0,
      refusedDrafts: 0,
      note: 'The 04:00 run didn’t start — nothing new today.',
    });
    return ok({ ok: true });
  };
}

/**
 * The model the app builds when nothing is injected. A missing key is not a boot
 * failure: the client answers `MODEL_NOT_CONFIGURED`, and the run records one
 * sentence while the app keeps serving (infrastructure-specification §6).
 */
export function defaultModelClient(): ModelClient {
  const config = modelConfigOrNull();
  return createModelClient({
    endpoint: config?.endpoint ?? '',
    apiKey: config?.apiKey ?? '',
    ...(config === null ? {} : { modelId: config.modelId }),
  });
}

export const MODEL_TIMEOUT_MS = MODEL_CALL_TIMEOUT_MS;
