/**
 * /api/brain — research, ask and latest read for the owner's project.
 *
 * The owner session (and same-origin write) is checked first via the shared
 * guard; the named project must belong to that owner before anything is read
 * or written. POST discriminates its action in the body with a strict Zod
 * schema: `research` runs the research desk, `ask` asks the Brain. GET returns
 * the project's latest research report and latest strategy.
 */

import { z } from 'zod';

import { readJson, jsonResponse, failureResponse } from '@/foundation/auth/request';
import { scope } from '@/foundation/db/tenancy';
import { BrainError, listReports } from '@/foundation/brain/brainRepo';
import { askBrain } from '@/foundation/brain/brainAsk';
import { resolveBrainDeps } from '@/foundation/brain/runtime';
import { runResearch } from '@/foundation/brain/researchDesk';
import { latestStrategy } from '@/foundation/brain/strategyMaker';
import { ProjectNotFound, projectRepo } from '@/foundation/project/repo';
import { ProviderError } from '@/foundation/provider/types';
import { guard, refusalFor } from '../projects/shared';

export const dynamic = 'force-dynamic';

const askBodySchema = z
  .object({
    action: z.literal('ask'),
    projectId: z.string().min(1),
    question: z.string().trim().min(1).max(1000),
  })
  .strict();

const researchBodySchema = z
  .object({
    action: z.literal('research'),
    projectId: z.string().min(1),
    niche: z.string().trim().min(1).max(200),
  })
  .strict();

const brainPostSchema = z.discriminatedUnion('action', [askBodySchema, researchBodySchema]);

const BRAIN_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  INVALID_STATUS: 409,
  PROVIDER_IMMUTABLE: 409,
};

function brainRefusalFor(error: unknown, event: string): Response {
  if (error instanceof BrainError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: false },
      BRAIN_STATUS[error.code] ?? 400,
    );
  }
  if (error instanceof ProviderError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      error.code === 'PROVIDER_UNAVAILABLE' ? 503 : 400,
    );
  }
  return refusalFor(error, event);
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const body = await readJson(request);
  if (!body.ok) {
    return refusalFor(new TypeError('the body is not JSON'), 'u3.brain.request_failed');
  }
  const parsed = brainPostSchema.safeParse(body.value);
  if (!parsed.success) {
    return refusalFor(
      new TypeError(parsed.error.issues[0]?.message ?? 'the body is not a brain request'),
      'u3.brain.request_failed',
    );
  }

  try {
    const projectId = scope(parsed.data.projectId).projectId;
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).get(projectId);
    if (!project) throw new ProjectNotFound(projectId);

    const deps = resolveBrainDeps(access.db);

    if (parsed.data.action === 'research') {
      const result = await runResearch(
        access.db,
        projectId,
        deps.hub,
        { niche: parsed.data.niche },
        { now: deps.now, logger: deps.logger },
      );
      return jsonResponse(
        {
          ok: true,
          report: result.report,
          droppedClaims: result.droppedClaims,
          searchCalls: result.searchCalls,
        },
        201,
      );
    }

    const result = await askBrain(
      access.db,
      projectId,
      deps.hub,
      { question: parsed.data.question },
      { metricsPort: deps.metricsPort, now: deps.now, logger: deps.logger },
    );
    if (result.refused) {
      return failureResponse(
        {
          code: 'UNGROUNDED_ANSWER',
          message: 'The answer could not be grounded in recorded sources or measured figures, so it was refused.',
          retryable: false,
        },
        422,
      );
    }
    return jsonResponse({
      ok: true,
      answer: result.answer,
      refused: false,
      sources: result.sources,
      provider: result.provider,
      model: result.model,
      decision: result.decision,
      metricsState: result.metricsState,
    });
  } catch (error) {
    return brainRefusalFor(error, 'u3.brain.request_failed');
  }
}

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;

  const url = new URL(request.url);
  const rawProjectId = url.searchParams.get('projectId') ?? '';
  try {
    const projectId = scope(rawProjectId).projectId;
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).get(projectId);
    if (!project) throw new ProjectNotFound(projectId);

    const reports = await listReports(access.db, projectId, { limit: 1 });
    const strategy = await latestStrategy(access.db, projectId);
    return jsonResponse({ ok: true, report: reports[0] ?? null, strategy });
  } catch (error) {
    return brainRefusalFor(error, 'u3.brain.read_failed');
  }
}
