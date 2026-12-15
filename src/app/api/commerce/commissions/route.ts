/** Owner commission imports (CSV/program report) and list. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import { importCommissions } from '@/foundation/commerce/commissionImport';
import { listCommissionImports } from '@/foundation/commerce/repo';

export const dynamic = 'force-dynamic';

const schema = z
  .object({
    projectId: z.string().min(1),
    offerId: z.string().min(1),
    source: z.enum(['program_report', 'owner_csv']),
    csv: z.string().optional(),
    rows: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .strict()
  .refine((value) => value.csv !== undefined || value.rows !== undefined, {
    message: 'csv or rows is required',
  });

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
    const page = await listCommissionImports(access.db, projectId, {
      ...(url.searchParams.get('cursor') ? { cursor: url.searchParams.get('cursor')! } : {}),
      ...(url.searchParams.get('limit') ? { limit: Number(url.searchParams.get('limit')) } : {}),
    });
    return jsonResponse({ ok: true, items: page.items, nextCursor: page.nextCursor });
  } catch (error) {
    return commerceRefusal(error, 'commerce.commissions_get_failed');
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const result = await importCommissions(access.db, {
      projectId,
      offerId: body.value.offerId,
      source: body.value.source,
      ...(body.value.csv === undefined ? {} : { csv: body.value.csv }),
      ...(body.value.rows === undefined ? {} : { rows: body.value.rows }),
    });
    return jsonResponse({ ok: true, ...result }, 201);
  } catch (error) {
    return commerceRefusal(error, 'commerce.commissions_post_failed');
  }
}
