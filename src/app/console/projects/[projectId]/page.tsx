import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { requireConsoleOwner } from '@/foundation/console/session';
import { readProjectView } from '@/foundation/console/projectView';
import { noticeFromQuery } from '@/foundation/console/ui-state';
import { ProjectNotFound } from '@/foundation/project/repo';
import { ProjectScreen } from '@/components/console/screens';

export const dynamic = 'force-dynamic';

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const { projectId } = await params;
  const { db, owner } = await requireConsoleOwner(`/console/projects/${projectId}`);
  let view;
  try {
    view = await readProjectView(db, owner, projectId);
  } catch (error) {
    if (error instanceof ProjectNotFound) notFound();
    throw error;
  }
  const query = searchParams ? await searchParams : {};
  const notice = noticeFromQuery(query['notice']);
  return <ProjectScreen view={view} notice={notice} />;
}
