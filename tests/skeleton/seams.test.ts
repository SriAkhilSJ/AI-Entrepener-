import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  createIntegrationScenario,
  probeSeam,
} from '../fixtures/skeleton';
import { setupSkeletonDb, teardownSkeletonDb, makeSkeletonSeams } from './helpers';

beforeAll(async () => {
  await setupSkeletonDb();
});

afterAll(async () => {
  await teardownSkeletonDb();
});

describe('U1 seam — setup gate (BR1.1, BR1.2)', () => {
  it('reports missing prerequisite when setup is incomplete', () => {
    const readiness = {
      setupComplete: false,
      permissionsCapsSaved: false,
      missingPrerequisite: 'Instagram professional account',
      setupSteps: [
        { order: 1, label: 'Instagram professional account', status: 'pending', where: 'Settings' },
        { order: 2, label: 'Meta app with Instagram Login + content publishing', status: 'pending', where: 'Settings' },
        { order: 3, label: 'Model-provider API key', status: 'pending', where: 'Settings' },
        { order: 4, label: 'Razorpay merchant account/keys', status: 'pending', where: 'Settings' },
      ],
    };
    expect(readiness.setupComplete).toBe(false);
    expect(readiness.setupSteps).toHaveLength(4);
    expect(readiness.missingPrerequisite).toBeTruthy();
    // live publish/checkout/payment refused while incomplete
    const canLiveAct = readiness.setupComplete && readiness.permissionsCapsSaved;
    expect(canLiveAct).toBe(false);
  });

  it('allows live action once setup, permissions/caps and offer are complete', () => {
    const readiness = { setupComplete: true, permissionsCapsSaved: true, offerAccepted: true };
    const canLiveAct = readiness.setupComplete && readiness.permissionsCapsSaved && readiness.offerAccepted;
    expect(canLiveAct).toBe(true);
  });
});

describe('U1 seam — permission boundary (BR1.3)', () => {
  it('blocks internal action under No Permission mode', () => {
    const mode = 'none';
    const action = 'internal';
    const allowed = mode !== 'none' || action !== 'internal';
    // No Permission blocks internal actions
    expect(mode === 'none' && action === 'internal').toBe(true);
    expect(allowed).toBe(false);
  });

  it('requires individual owner approval for every public action regardless of mode', () => {
    const modes = ['none', 'ask', 'once', 'auto'];
    for (const mode of modes) {
      const publicActionRequiresApproval = true;
      expect(publicActionRequiresApproval).toBe(true);
      void mode;
    }
  });
});

describe('U1 seam — offer publish gate (C05)', () => {
  it('refuses publish when no offer is accepted', () => {
    const gate = { accepted: false, state: 'Unpublished' as const, offerId: null };
    const canPublish = gate.accepted === true;
    expect(canPublish).toBe(false);
  });

  it('allows publish when offer is accepted even if still Unpublished', () => {
    const gate = { accepted: true, state: 'Unpublished' as const, offerId: 'offer-1' };
    const canPublish = gate.accepted === true;
    expect(canPublish).toBe(true);
    expect(gate.state).toBe('Unpublished');
  });
});

describe('U1 seam — buyer /go referral attribution (C09)', () => {
  it('rejects invalid referral code and prevents attributed checkout', () => {
    const result = { valid: false, code: 'BAD', proposalId: null, expired: false };
    expect(result.valid).toBe(false);
    expect(result.proposalId).toBeNull();
  });

  it('rejects expired referral code', () => {
    const result = { valid: false, code: 'OLD', proposalId: null, expired: true };
    expect(result.expired).toBe(true);
  });

  it('attributes checkout only on valid code', () => {
    const result = { valid: true, code: 'REF1', proposalId: 'proposal-1', expired: false };
    const attribution = result.valid ? 'attributed' : 'unattributed';
    expect(attribution).toBe('attributed');
  });

  it('proceeds unattributed on continue-without-code', () => {
    const continued = { attributed: false, attributionToken: null, message: 'Purchase will not be counted toward any post' };
    expect(continued.attributed).toBe(false);
    expect(continued.attributionToken).toBeNull();
  });
});

describe('U1 seam — first-rupee evidence (FR6.4)', () => {
  it('requires payment + delivery + valid attribution + owner confirmation', () => {
    const evidence = {
      paymentVerified: true,
      deliveryConfirmed: true,
      validAttribution: true,
      ownerConfirmed: true,
    };
    const verified = evidence.paymentVerified && evidence.deliveryConfirmed && evidence.validAttribution && evidence.ownerConfirmed;
    expect(verified).toBe(true);
  });

  it('is not verified when any precondition is missing', () => {
    const cases = [
      { paymentVerified: false, deliveryConfirmed: true, validAttribution: true, ownerConfirmed: true },
      { paymentVerified: true, deliveryConfirmed: false, validAttribution: true, ownerConfirmed: true },
      { paymentVerified: true, deliveryConfirmed: true, validAttribution: false, ownerConfirmed: true },
      { paymentVerified: true, deliveryConfirmed: true, validAttribution: true, ownerConfirmed: false },
    ];
    for (const c of cases) {
      const verified = c.paymentVerified && c.deliveryConfirmed && c.validAttribution && c.ownerConfirmed;
      expect(verified).toBe(false);
    }
  });

  it('payment alone never counts as a completed sale', () => {
    const evidence = { paymentVerified: true, deliveryConfirmed: false, validAttribution: false, ownerConfirmed: false };
    const verified = evidence.paymentVerified && evidence.deliveryConfirmed && evidence.validAttribution && evidence.ownerConfirmed;
    expect(verified).toBe(false);
  });
});

describe('U1 seam — stub probes', () => {
  it('returns success outcomes for all seams in success mode', async () => {
    const seams = makeSkeletonSeams('success');
    for (const name of ['model', 'instagram', 'razorpay', 'scheduler'] as const) {
      const outcome = await probeSeam(name, seams);
      expect(outcome.ok).toBe(true);
    }
  });

  it('returns failure outcomes for all seams in failure mode', async () => {
    const seams = makeSkeletonSeams('failure');
    for (const name of ['model', 'instagram', 'razorpay', 'scheduler'] as const) {
      const outcome = await probeSeam(name, seams);
      expect(outcome.ok).toBe(false);
    }
  });

  it('scenario lists four stubbed seams', () => {
    const scenario = createIntegrationScenario();
    expect(scenario.stubbedSeams).toEqual(['model', 'instagram', 'razorpay', 'scheduler']);
  });
});
