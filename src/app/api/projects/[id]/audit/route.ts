/**
 * GET /api/projects/[id]/audit — one keyset page, newest first (BR1.11, §W7).
 *
 * `before` and `beforeId` are the last row of the page you already have. Both or
 * neither: a cursor that names only a time cannot separate two entries written in
 * the same millisecond, which is exactly what a mutation plus its audit entry looks
 * like.
 */

import { jsonResponse } from '@/foundation/auth/request';
import { AUDIT_PAGE_DEFAULT, auditPage } from '@/foundation/audit/page';
import { guard, refusalFor } from '../../shared';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;

  const { id } = await params;
  const search = new URL(request.url).searchParams;

  const limitRaw = Number.parseInt(search.get('limit') ?? '', 10);
  const before = search.get('before');
  const beforeId = search.get('beforeId');

  if ((before === null) !== (beforeId === null)) {
    return refusalFor(new TypeError('before and beforeId travel together'), 'u1.projects.audit_failed');
  }

  let cursor = null;
  if (before !== null && beforeId !== null) {
    const occurredAt = new Date(before);
    if (Number.isNaN(occurredAt.getTime())) {
      return refusalFor(new TypeError('before must be an ISO timestamp'), 'u1.projects.audit_failed');
    }
    cursor = { occurredAt, entryId: beforeId };
  }

  try {
    const entries = await auditPage(access.db, id, {
      ownerId: access.owner.ownerId,
      limit: Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : AUDIT_PAGE_DEFAULT,
      before: cursor,
    });
    const last = entries[entries.length - 1];
    return jsonResponse({
      ok: true,
      entries,
      next:
        entries.length === 0 || last === undefined
          ? null
          : { before: last.occurredAt.toISOString(), beforeId: last.entryId },
    });
  } catch (error) {
    return refusalFor(error, 'u1.projects.audit_failed');
  }
}
