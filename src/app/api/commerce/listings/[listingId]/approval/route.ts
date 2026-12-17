/** Owner listing approval sync: reads and validates the existing U4 Approval. */

import { z } from 'zod';
import { jsonResponse } from '@/foundation/auth/request';
import {
  commerceRefusal,
  guard,
  ownedProjectId,
  readStrictBody,
} from '@/app/api/commerce/shared';
import { syncListingApproval } from '@/foundation/commerce/listing';

export const dynamic = 'force-dynamic';

const schema = z.object({ projectId: z.string().min(1), approvalId: z.string().min(1) }).strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ listingId: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, schema);
  if (!body.ok) return body.response;
  try {
    const { listingId } = await params;
    const projectId = await ownedProjectId(access.db, access.owner.ownerId, body.value.projectId);
    const listing = await syncListingApproval(
      access.db,
      projectId,
      listingId,
      body.value.approvalId,
    );
    return jsonResponse({
      ok: true,
      listingId: listing.listingId,
      version: listing.version,
      contentHash: listing.contentHash,
      reviewItemId: listing.reviewItemId,
      approvalId: listing.approvalId,
      state: listing.state,
      listing,
    });
  } catch (error) {
    return commerceRefusal(error, 'commerce.listing_approval_failed');
  }
}
