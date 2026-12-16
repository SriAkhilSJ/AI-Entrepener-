import { setPortfolioCap } from '@/foundation/ledger/ledger';
import { readCapsView } from '@/foundation/ledger/caps-view';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { capsRaiseBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, capsRaiseBodySchema);
  if (!body.ok) return body.response;
  const owned = await ownedProject(access.db, access.owner.ownerId, body.data.projectId);
  if (!owned.ok) return owned.response;
  try {
    await setPortfolioCap(access.db, body.data.newLimitMinor, body.data.note);
    const capsView = await readCapsView(access.db, access.owner.ownerId, owned.projectId);
    return jsonOk({
      caps: capsView.caps,
      pendingOverCap: capsView.pendingOverCap,
      asOf: capsView.asOf,
      capsView,
    });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/caps/raise',
      action: 'raise',
      projectId: owned.projectId,
    });
  }
}
