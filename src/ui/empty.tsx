import type { ReactNode } from 'react';

export type EmptyStateProps = {
  /** One sentence saying what will appear here. */
  children: ReactNode;
};

export function EmptyState({ children }: EmptyStateProps): ReactNode {
  return <p className="empty">{children}</p>;
}
