import type { ReactNode } from 'react';
import { SetupSteps } from './setup-steps';

export default function SetupPage(): ReactNode {
  return (
    <>
      <h1 className="page-title">First run</h1>
      <p className="muted">Two steps before anything can be approved.</p>
      <SetupSteps />
    </>
  );
}
