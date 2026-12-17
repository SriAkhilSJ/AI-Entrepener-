import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { requireConsoleOwner } from '@/foundation/console/session';
import { readBrainView } from '@/foundation/console/brainView';
import { ProjectNotFound } from '@/foundation/project/repo';
import { BrainScreen } from '@/components/console/screens';

export const dynamic = 'force-dynamic';

export default async function BrainPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}): Promise<ReactNode> {
  const { projectId } = await params;
  const { db, owner } = await requireConsoleOwner(`/console/projects/${projectId}/brain`);
  let view;
  try {
    view = await readBrainView(db, owner, projectId);
  } catch (error) {
    if (error instanceof ProjectNotFound) notFound();
    throw error;
  }
  return <BrainScreen view={view} />;
}
