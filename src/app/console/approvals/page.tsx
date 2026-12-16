import type { ReactNode } from 'react';
import { requireConsoleOwner } from '@/foundation/console/session';
import { readApprovalsView } from '@/foundation/console/approvalsView';
import { ApprovalsScreen } from '@/components/console/screens';

export const dynamic = 'force-dynamic';

export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactNode> {
  const { db, owner } = await requireConsoleOwner('/console/approvals');
  const params = searchParams ? await searchParams : {};
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const itemId = first(params['item']);
  const cursor = first(params['cursor']);
  const rawLimit = first(params['limit']);
  const parsedLimit = rawLimit ? Number(rawLimit) : undefined;
  const limit = parsedLimit && Number.isFinite(parsedLimit) ? Math.min(50, Math.max(1, Math.trunc(parsedLimit))) : 50;
  const view = await readApprovalsView(db, owner, {
    ...(itemId ? { itemId } : {}),
    ...(cursor ? { cursor } : {}),
    limit,
  });
  return <ApprovalsScreen view={view} {...(itemId ? { highlightItemId: itemId } : {})} />;
}
