/**
 * U1 walking-skeleton integration fixtures.
 *
 * `SkeletonIntegrationScenario` and `SkeletonRunRecord` are in-memory only:
 * they are never persisted and are not imported by later units (U2–U9). The
 * stubbed seams (model, Instagram, Razorpay, scheduler) return deterministic
 * success/failure outcomes so both happy-path and failure-stub assertions are
 * reproducible. No live external calls are ever made.
 */

export type SeamBehavior = 'success' | 'failure';

export type StubOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export type SkeletonSeamName = 'model' | 'instagram' | 'razorpay' | 'scheduler';

export type SkeletonIntegrationScenario = {
  scenarioId: string;
  description: string;
  stubbedSeams: SkeletonSeamName[];
  expectedHappyPath: string[];
  expectedFailureStub: Record<
    SkeletonSeamName,
    { success: StubOutcome<unknown>; failure: StubOutcome<unknown> }
  >;
};

export type SkeletonRunRecord = {
  runId: string;
  scenarioId: string;
  result: 'passed' | 'failed';
  startedAt: string;
  completedAt: string;
  green: boolean;
};

export interface ModelSeam {
  behavior: SeamBehavior;
  setBehavior(b: SeamBehavior): void;
  draft(input: { prompt: string }): Promise<{ draft: string; selfEval: { R1: number; R7: number } }>;
}

export function makeModelSeam(initial: SeamBehavior = 'success'): ModelSeam {
  const seam: ModelSeam = {
    behavior: initial,
    setBehavior(b) {
      seam.behavior = b;
    },
    async draft() {
      if (seam.behavior === 'failure') throw new Error('model seam failure');
      return { draft: 'stubbed draft', selfEval: { R1: 0.9, R7: 0.9 } };
    },
  };
  return seam;
}

export interface InstagramSeam {
  behavior: SeamBehavior;
  setBehavior(b: SeamBehavior): void;
  publish(input: { proposalId: string; referralCode: string }): Promise<{ platformPostId: string }>;
  collectMetrics(input: { publicationId: string }): Promise<{ measured: boolean; value: number | null }>;
}

export function makeInstagramSeam(initial: SeamBehavior = 'success'): InstagramSeam {
  const seam: InstagramSeam = {
    behavior: initial,
    setBehavior(b) {
      seam.behavior = b;
    },
    async publish(input) {
      if (seam.behavior === 'failure') throw new Error('instagram seam failure');
      return { platformPostId: `ig_${input.proposalId}` };
    },
    async collectMetrics() {
      if (seam.behavior === 'failure') throw new Error('instagram seam failure');
      return { measured: false, value: null };
    },
  };
  return seam;
}

export interface RazorpaySeam {
  behavior: SeamBehavior;
  setBehavior(b: SeamBehavior): void;
  createCheckout(input: { projectId: string; listingId: string; amountMinor: number }): Promise<{
    checkoutUrl: string;
    providerRef: string;
  }>;
  verifyPayment(input: { providerPaymentId: string }): Promise<{ verified: boolean }>;
  recordEvidence(input: { saleId: string }): Promise<{ verified: boolean }>;
}

export function makeRazorpaySeam(initial: SeamBehavior = 'success'): RazorpaySeam {
  const seam: RazorpaySeam = {
    behavior: initial,
    setBehavior(b) {
      seam.behavior = b;
    },
    async createCheckout(input) {
      if (seam.behavior === 'failure') throw new Error('razorpay seam failure');
      return { checkoutUrl: `https://pay.example/${input.listingId}`, providerRef: `plink_${input.listingId}` };
    },
    async verifyPayment() {
      if (seam.behavior === 'failure') throw new Error('razorpay seam failure');
      return { verified: true };
    },
    async recordEvidence() {
      if (seam.behavior === 'failure') throw new Error('razorpay seam failure');
      return { verified: true };
    },
  };
  return seam;
}

export interface SchedulerSeam {
  behavior: SeamBehavior;
  setBehavior(b: SeamBehavior): void;
  runDaily(input: { projectId: string; scheduledForIst: string }): Promise<{
    outcome: 'completed' | 'skipped_paused' | 'blocked_missing_prerequisite' | 'already_ran';
  }>;
}

export function makeSchedulerSeam(initial: SeamBehavior = 'success'): SchedulerSeam {
  const seam: SchedulerSeam = {
    behavior: initial,
    setBehavior(b) {
      seam.behavior = b;
    },
    async runDaily() {
      if (seam.behavior === 'failure') throw new Error('scheduler seam failure');
      return { outcome: 'completed' };
    },
  };
  return seam;
}

export type SkeletonSeams = {
  model: ModelSeam;
  instagram: InstagramSeam;
  razorpay: RazorpaySeam;
  scheduler: SchedulerSeam;
};

export const SKELETON_SCENARIO_ID = 'u1-happy-path';

export function createIntegrationScenario(): SkeletonIntegrationScenario {
  return {
    scenarioId: SKELETON_SCENARIO_ID,
    description: 'Thin end-to-end first-rupee loop with stubbed external seams.',
    stubbedSeams: ['model', 'instagram', 'razorpay', 'scheduler'],
    expectedHappyPath: [
      'setup-gate',
      'offer-accepted',
      'draft',
      'self-eval',
      'approval',
      'publish',
      'metrics',
      'payment',
      'evidence',
    ],
    expectedFailureStub: {
      model: {
        success: { ok: true, value: 'draft' },
        failure: { ok: false, error: 'model seam failure' },
      },
      instagram: {
        success: { ok: true, value: 'platformPostId' },
        failure: { ok: false, error: 'instagram seam failure' },
      },
      razorpay: {
        success: { ok: true, value: 'verified' },
        failure: { ok: false, error: 'razorpay seam failure' },
      },
      scheduler: {
        success: { ok: true, value: 'completed' },
        failure: { ok: false, error: 'scheduler seam failure' },
      },
    },
  };
}

export async function runSkeleton(
  scenario: SkeletonIntegrationScenario,
  seams: SkeletonSeams,
  startedAt: Date = new Date('2026-12-10T09:00:00.000Z'),
): Promise<SkeletonRunRecord> {
  const completedAt = new Date(startedAt.getTime() + 60_000);
  let green = true;
  let result: 'passed' | 'failed' = 'passed';
  try {
    const draft = await seams.model.draft({ prompt: 'draft one' });
    if (!draft.draft) throw new Error('no draft');
    if (draft.selfEval.R1 < 0.5) throw new Error('self-eval failed');

    const pub = await seams.instagram.publish({ proposalId: 'proposal-1', referralCode: 'REF1' });
    if (!pub.platformPostId) throw new Error('publish failed');

    const metrics = await seams.instagram.collectMetrics({ publicationId: pub.platformPostId });
    if (metrics.measured && metrics.value === null) throw new Error('metric inconsistency');

    const checkout = await seams.razorpay.createCheckout({
      projectId: 'project-1',
      listingId: 'listing-1',
      amountMinor: 49_900,
    });
    if (!checkout.checkoutUrl) throw new Error('no checkout');

    const payment = await seams.razorpay.verifyPayment({ providerPaymentId: 'pay_1' });
    if (!payment.verified) throw new Error('payment not verified');

    const evidence = await seams.razorpay.recordEvidence({ saleId: 'sale-1' });
    if (!evidence.verified) throw new Error('evidence not verified');

    const daily = await seams.scheduler.runDaily({
      projectId: 'project-1',
      scheduledForIst: '2026-12-10T09:00:00+05:30',
    });
    if (daily.outcome !== 'completed') throw new Error('daily run not completed');

    void scenario;
  } catch {
    green = false;
    result = 'failed';
  }
  return {
    runId: `run-${scenario.scenarioId}`,
    scenarioId: scenario.scenarioId,
    result,
    startedAt: startedAt.toISOString(),
    completedAt: completedAt.toISOString(),
    green,
  };
}

export async function probeSeam(
  name: SkeletonSeamName,
  seams: SkeletonSeams,
): Promise<StubOutcome<string>> {
  try {
    switch (name) {
      case 'model': {
        const r = await seams.model.draft({ prompt: 'probe' });
        return { ok: true, value: r.draft };
      }
      case 'instagram': {
        const r = await seams.instagram.publish({ proposalId: 'probe', referralCode: 'PROBE' });
        return { ok: true, value: r.platformPostId };
      }
      case 'razorpay': {
        const r = await seams.razorpay.verifyPayment({ providerPaymentId: 'probe' });
        return r.verified ? { ok: true, value: 'verified' } : { ok: false, error: 'not verified' };
      }
      case 'scheduler': {
        const r = await seams.scheduler.runDaily({ projectId: 'probe', scheduledForIst: '2026-12-10T09:00:00+05:30' });
        return { ok: true, value: r.outcome };
      }
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
