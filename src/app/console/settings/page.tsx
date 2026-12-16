import type { ReactNode } from 'react';
import { requireConsoleOwner } from '@/foundation/console/session';
import { readSettingsView } from '@/foundation/console/settingsView';
import { SettingsScreen } from '@/components/console/screens';

export const dynamic = 'force-dynamic';

export default async function SettingsPage(): Promise<ReactNode> {
  const { db, owner } = await requireConsoleOwner('/console/settings');
  const view = await readSettingsView(db, owner);
  return <SettingsScreen view={view} />;
}
