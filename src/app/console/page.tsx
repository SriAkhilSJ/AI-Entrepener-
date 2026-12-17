import type { ReactNode } from 'react';
import { requireConsoleOwner } from '@/foundation/console/session';
import { readPortfolioView } from '@/foundation/console/portfolioView';
import { PortfolioScreen } from '@/components/console/screens';

export const dynamic = 'force-dynamic';

export default async function PortfolioPage(): Promise<ReactNode> {
  const { db, owner } = await requireConsoleOwner('/console');
  const view = await readPortfolioView(db, owner);
  return <PortfolioScreen view={view} />;
}
