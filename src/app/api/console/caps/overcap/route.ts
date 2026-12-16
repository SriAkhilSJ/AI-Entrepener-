import { authorizeOverCap } from '@/foundation/ledger/ledger';
import { readCapsView } from '@/foundation/ledger/caps-view';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { capsOvercapBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, capsOvercapBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    const authorization = await authorizeOverCap(
      access.db,
      owned.projectId,
      body.data.operationRef,
      body.data.estimateMinor,
      body.data.note ? { note: body.data.note } : {},
    );
    const state = authorization.consumedAt
      ? 'Consumed'
      : authorization.expiresAt && new Date(authorization.expiresAt).getTime() <= Date.now()
        ? 'Expired'
        : 'Active';
    const capsView = await readCapsView(access.db, access.owner.ownerId, owned.projectId);
    return jsonOk({
      authorization: {
        authorizationId: authorization.authorizationId,
        operationRef: authorization.operationRef,
        amountMinor: authorization.amountMinor,
        capKind: authorization.capKind,
        issuedAt: authorization.issuedAt,
        expiresAt: authorization.expiresAt,
        state,
      },
      caps: capsView.caps,
      pendingOverCap: capsView.pendingOverCap,
      asOf: capsView.asOf,
      capsView,
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/caps/overcap',
      action: 'overcap',
      projectId: owned.projectId,
    });
  }
}
