import { projectRepo } from '@/foundation/project/repo';
import { connectInstagramWithToken } from '@/foundation/instagram/connection';
import { consoleRefusal, consoleGuard, jsonOk, readStrictBody } from '@/app/api/console/shared';
import { createProjectBodySchema } from '@/foundation/console/validation';
import { errorCodeOf, plainError } from '@/foundation/console/errors';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const access = await consoleGuard(request, { write: true });
  if (!access.ok) return access.response;
  const body = await readStrictBody(request, createProjectBodySchema);
  if (!body.ok) return body.response;
  let project;
  try {
    project = await projectRepo(access.owner.ownerId, { db: access.db }).create({
      name: body.data.name,
      niche: body.data.niche,
      businessModel: body.data.businessModel,
      ...(body.data.autonomyMode ? { autonomyMode: body.data.autonomyMode } : {}),
    });
  } catch (error) {
    return consoleRefusal(error, { route: '/api/console/projects', action: 'create' });
  }
  let connect: { status: 'skipped' | 'connected' | 'failed'; field?: string; message?: string } = {
    status: 'skipped',
  };
  if (body.data.connect) {
    try {
      await connectInstagramWithToken(access.db, access.owner.ownerId, {
        projectId: project.projectId,
        providerAccountId: body.data.connect.providerAccountId,
        username: body.data.connect.username,
        token: body.data.connect.token,
      });
      connect = { status: 'connected' };
    } catch (error) {
      const field = (error as { field?: unknown }).field;
      connect = {
        status: 'failed',
        ...(typeof field === 'string' ? { field } : { field: 'connection' }),
        message: plainError(error, 'Instagram could not be connected. Connect it later from the project page.'),
      };
    }
  }
  void errorCodeOf;
  return jsonOk({ project, connect, run: { status: 'skipped' } }, 201);
}
