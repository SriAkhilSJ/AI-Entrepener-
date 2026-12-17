import { submitForReview } from '@/foundation/content/reviewDesk';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { studioOpenBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, studioOpenBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const item = await submitForReview(access.db, owned.projectId, body.data.contentItemId);
    return jsonOk({
      itemId: item.itemId,
      version: item.version,
      contentHash: item.contentHash,
      state: item.state,
      approved: false,
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/studio/open',
      action: 'open',
      projectId: owned.projectId,
    });
  }
}
