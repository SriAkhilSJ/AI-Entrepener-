import type { ReactNode } from 'react';
import { SignInForm } from './signin-form';

export default function SignInPage(): ReactNode {
  return (
    <div className="narrow">
      <h1 className="page-title">Sign in</h1>
      <p className="muted">One account, no sign-up. This is the owner&apos;s door.</p>
      <SignInForm />
    </div>
  );
}
