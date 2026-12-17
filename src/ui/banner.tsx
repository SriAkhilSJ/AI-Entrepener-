import type { ReactNode } from 'react';

export type BannerProps = {
  /** The plain sentence. Text, never colour alone (Y2). */
  children: ReactNode;
  /** The one action that fixes it, when there is one. */
  action?: ReactNode;
};

/** A disconnected or paused notice, on every screen (States Every Screen Must Have). */
export function Banner({ children, action }: BannerProps): ReactNode {
  return (
    <div className="banner" role="status">
      <span>{children}</span>
      {action}
    </div>
  );
}
