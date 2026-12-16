import { applyLifecycleHooksInTransaction } from '@/foundation/content/reviewDesk';
import { projectRepo } from '@/foundation/project/repo';
import { consoleGuard, consoleRefusal, jsonOk, ownedProject, readStrictBody } from '@/app/api/console/shared';
import { lifecycleBodySchema } from '@/foundation/console/validation';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, lifecycleBodySchema);
  if (!body.ok) return body.response;
  const { projectId: rawProjectId } = await params;
  const owned = await ownedProject(access.db, access.owner.ownerId, rawProjectId);
  if (!owned.ok) return owned.response;
  try {
    const project = await projectRepo(access.owner.ownerId, { db: access.db }).setLifecycle(
      owned.projectId as never,
      body.data.state,
      body.data.reason ?? '',
      {
        onTransition: async (tx, transition) => {
          await applyLifecycleHooksInTransaction(tx, owned.projectId, transition);
        },
      },
    );
    return jsonOk({ project });
  } catch (error) {
    return consoleRefusal(error, {
      route: '/api/console/projects/[projectId]/lifecycle',
      action: 'lifecycle',
      projectId: owned.projectId,
    });
  }
}
