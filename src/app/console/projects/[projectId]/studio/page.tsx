import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { requireConsoleOwner } from '@/foundation/console/session';
import { readStudioView } from '@/foundation/console/studioView';
import { ProjectNotFound } from '@/foundation/project/repo';
import { StudioScreen } from '@/components/console/screens';

export const dynamic = 'force-dynamic';

export default async function StudioPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}): Promise<ReactNode> {
  const { projectId } = await params;
  const { db, owner } = await requireConsoleOwner(`/console/projects/${projectId}/studio`);
  let view;
  try {
    view = await readStudioView(db, owner, projectId);
  } catch (error) {
    if (error instanceof ProjectNotFound) notFound();
    throw error;
  }
  return <StudioScreen view={view} />;
}
