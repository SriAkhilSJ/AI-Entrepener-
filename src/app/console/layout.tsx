import type { ReactNode } from 'react';
import './console.css';
import { requireConsoleOwner } from '@/foundation/console/session';
import { readOwnerIdentity } from '@/foundation/auth/owner-profile';
import { projectRepo } from '@/foundation/project/repo';
import { ConsoleShell } from '@/components/console/shell';

export const dynamic = 'force-dynamic';

export default async function ConsoleLayout({ children }: { children: ReactNode }): Promise<ReactNode> {
  const { db, owner } = await requireConsoleOwner('/console');
  const [identity, projects] = await Promise.all([
    readOwnerIdentity(db, owner.ownerId).catch(() => null),
    projectRepo(owner.ownerId, { db }).list().catch(() => []),
  ]);
  return (
    <div className="console-root">
      <ConsoleShell
        ownerName={identity?.email ?? 'Owner'}
        projects={projects.map((p) => ({ projectId: p.projectId, name: p.name, lifecycle: p.lifecycle }))}
      >
        {children}
      </ConsoleShell>
    </div>
  );
}
