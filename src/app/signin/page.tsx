import type { ReactNode } from 'react';
import { safeSigninNext } from './next-path';
import { SignInForm } from './signin-form';

export default async function SignInPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}): Promise<ReactNode> {
  const params = searchParams ? await searchParams : {};
  const returnTo = safeSigninNext(params['next']);
  return (
    <div className="narrow">
      <h1 className="page-title">Sign in</h1>
      <p className="muted">One account, no sign-up. This is the owner&apos;s door.</p>
      <SignInForm returnTo={returnTo} />
    </div>
  );
}
