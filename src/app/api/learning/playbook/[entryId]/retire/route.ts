/** POST /api/learning/playbook/[entryId]/retire — state-conditional retirement. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import { retirePlaybookEntry } from '@/foundation/learning/playbook';
import { resolveLearningRuntime } from '@/foundation/learning/runtime';
import { guard, learningRefusal, ownedProjectId, readStrictBody } from '@/app/api/learning/shared';

export const dynamic = 'force-dynamic';

const schema = z.object({ projectId: z.string().min(1) }).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ entryId: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const { entryId } = await params;
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const now = resolveLearningRuntime(access.db).now();
    const result = await retirePlaybookEntry(access.db, projectId, entryId, now);
    return jsonResponse({ ok: true, entry: result.entry, changed: result.changed });
  } catch (error) {
    return learningRefusal(error, 'learning.playbook_retire_failed');
  }
}
