import { approveItem, editReviewItem, getReviewItem, rejectItem } from '@/foundation/content/reviewDesk';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { decideBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, decideBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    if (body.data.action === 'approve') {
      const approval = await approveItem(
        access.db,
        access.owner.ownerId,
        owned.projectId,
        body.data.itemId,
        body.data.version,
        body.data.contentHash,
        body.data.scheduledAt ?? null,
      );
      return jsonOk({ approval });
    }
    if (body.data.action === 'edit') {
      const current = await getReviewItem(access.db, owned.projectId, body.data.itemId);
      if (
        !current ||
        current.version !== body.data.version ||
        current.contentHash !== body.data.contentHash
      ) {
        return consoleRefusal(
          Object.assign(new Error('stale'), { code: 'APPROVAL_STALE' }),
          { route: '/api/console/decide', action: 'edit', projectId: owned.projectId },
        );
      }
      const item = await editReviewItem(
        access.db,
        access.owner.ownerId,
        owned.projectId,
        body.data.itemId,
        (body.data.patch ?? {}) as never,
      );
      return jsonOk({ item });
    }
    const item = await rejectItem(
      access.db,
      access.owner.ownerId,
      owned.projectId,
      body.data.itemId,
      body.data.version,
      body.data.contentHash,
      body.data.reason ?? '',
    );
    return jsonOk({ item });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/decide',
      action: body.data.action,
      projectId: owned.projectId,
    });
  }
}
