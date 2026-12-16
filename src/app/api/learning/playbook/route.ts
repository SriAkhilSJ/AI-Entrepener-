/** GET/POST /api/learning/playbook — bounded entries, owner manual pattern upsert. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  learningGateValue,
  learningPatternKindValue,
  learningEvidenceOutcomeValue,
} from '@/foundation/db/u7-schema';
import { transaction } from '@/foundation/db/client';
import { listPlaybookEntries, upsertPatternEntry } from '@/foundation/learning/playbook';
import { guard, learningRefusal, ownedProjectId, readStrictBody } from '@/app/api/learning/shared';

export const dynamic = 'force-dynamic';

const evidenceSchema = z
  .object({
    analysisId: z.string().uuid().nullable().optional(),
    experimentId: z.string().uuid().nullable().optional(),
    planChangeId: z.string().uuid().nullable().optional(),
    decisionId: z.string().uuid().nullable().optional(),
    observed: z.string().trim().min(1).max(1000),
    expected: z.string().trim().min(1).max(1000),
    outcome: z.enum(learningEvidenceOutcomeValue.enumValues).nullable().optional(),
  })
  .strict();

const postSchema = z
  .object({
    projectId: z.string().min(1),
    patternKey: z.string().trim().min(1).max(200),
    kind: z.enum(learningPatternKindValue.enumValues),
    gate: z.enum(learningGateValue.enumValues).nullable().optional(),
    pattern: z.string().trim().min(1).max(1000),
    evidence: evidenceSchema.optional(),
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;
  try {
    const url = new URL(request.url);
    const projectId = await ownedProjectId(
      access.db,
      access.owner.ownerId,
      url.searchParams.get('projectId') ?? '',
    );
    const cursor = url.searchParams.get('cursor');
    const limitRaw = url.searchParams.get('limit');
    const limit = limitRaw === null ? undefined : Number(limitRaw);
    const page = await listPlaybookEntries(access.db, projectId, {
      ...(cursor !== null ? { cursor } : {}),
      ...(limit !== undefined ? { limit } : {}),
    });
    return jsonResponse({ ok: true, projectId, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return learningRefusal(error, 'learning.playbook_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, postSchema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const entry = await transaction(async (tx) => {
      return upsertPatternEntry(tx, {
        projectId,
        patternKey: body.value.patternKey,
        kind: body.value.kind,
        gate: body.value.gate ?? null,
        pattern: body.value.pattern,
        ...(body.value.evidence !== undefined ? { evidence: body.value.evidence } : {}),
        now: new Date(),
      });
    }, access.db);
    return jsonResponse({ ok: true, entry });
  } catch (error) {
    return learningRefusal(error, 'learning.playbook_post_failed');
  }
}
