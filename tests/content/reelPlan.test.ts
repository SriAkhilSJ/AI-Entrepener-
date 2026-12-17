import { describe, expect, it } from 'vitest';
import {
  buildReelPlanPrompt,
  normalizeReelPlan,
  parseReelPlanAnswer,
  type ReelPlan,
} from '../../src/foundation/content/reelPlan';

function validPlan(): ReelPlan {
  return normalizeReelPlan({
    businessObjective: 'Educate small-shop owners about slow DM replies',
    targetAudience: 'Indian small-shop owners',
    hook: 'Customer asks price... you reply hours later?',
    durationSec: 9,
    scenes: [
      {
        durationSec: 3,
        sceneType: 'hook',
        onScreenText: 'Customer asks price... you reply hours later?',
        narration: 'Customer asks the price, and you reply hours later?',
        visual: 'Bold navy typography',
        transition: 'fade',
      },
      {
        durationSec: 4,
        sceneType: 'demo',
        onScreenText: 'Orders. Packing. Calls...',
        narration: 'Between orders, packing and calls, the customer may move on.',
        visual: 'Mock DM chat card',
        transition: 'slide_up',
        mockDm: {
          contactName: 'Maya Boutique',
          incoming: 'Hi, price for this kurti?',
          outgoing: 'Hi! This kurti is Rs 899. Want the available sizes?',
          timeChip: '2 hours later...',
        },
      },
      {
        durationSec: 2,
        sceneType: 'cta',
        onScreenText: 'Want 5 free replies for your shop DMs?',
        narration: 'Want five free replies? Just DM sample.',
        visual: 'Orange CTA button',
        transition: 'fade',
      },
    ],
    callToAction: 'DM SAMPLE',
    caption: 'A few ready-to-use replies make answering easier. DM SAMPLE.',
    fictionalDisclosure: 'Fictional shop example. Replies must match your real stock, prices & policies.',
  });
}

describe('reel plan schema and parsing', () => {
  it('accepts a valid three-scene plan and normalises duration to the scene total', () => {
    const parsed = parseReelPlanAnswer(JSON.stringify(validPlan()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plan.scenes).toHaveLength(3);
    expect(parsed.plan.durationSec).toBe(9);
  });

  it('accepts fenced JSON and a wrapped { reelPlan } answer', () => {
    const wrapped = { reelPlan: validPlan() };
    const parsed = parseReelPlanAnswer('```json\n' + JSON.stringify(wrapped) + '\n```');
    expect(parsed.ok).toBe(true);
  });

  it('refuses malformed JSON and non-plan shapes', () => {
    expect(parseReelPlanAnswer('not json').ok).toBe(false);
    expect(parseReelPlanAnswer('{"scenes":[]}').ok).toBe(false);
  });

  it('requires a fictional disclosure whenever a mock DM appears', () => {
    const plan = validPlan();
    plan.fictionalDisclosure = null;
    const parsed = parseReelPlanAnswer(JSON.stringify(plan));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.issues.some((issue) => /fictionalDisclosure/i.test(issue))).toBe(true);
    }
  });

  it('requires the last scene to be a CTA and the durations to fit the plan', () => {
    const plan = validPlan();
    plan.scenes[2] = { ...plan.scenes[2]!, sceneType: 'benefit' };
    expect(parseReelPlanAnswer(JSON.stringify(plan)).ok).toBe(false);

    const tooLong = validPlan();
    tooLong.scenes[0] = { ...tooLong.scenes[0]!, durationSec: 6 };
    tooLong.scenes[1] = { ...tooLong.scenes[1]!, durationSec: 6 };
    tooLong.scenes[2] = { ...tooLong.scenes[2]!, durationSec: 6 };
    tooLong.durationSec = 18;
    // 18s is the upper bound; exceeding the upper bound via a scene is rejected.
    tooLong.scenes[1] = { ...tooLong.scenes[1]!, durationSec: 7 };
    expect(parseReelPlanAnswer(JSON.stringify(tooLong)).ok).toBe(false);
  });

  it('builds a prompt demanding the structured scenes, CTA and disclosure rule', () => {
    const prompt = buildReelPlanPrompt({
      projectName: 'AI Digital Marketing',
      niche: 'Digital marketing for small businesses',
      objective: 'Educate Indian small-shop owners about slow replies',
      audienceHint: 'Small-shop owners handling DMs',
    });
    expect(prompt.system).toContain('mockDm');
    expect(prompt.system).toContain('fictionalDisclosure');
    expect(prompt.system).toContain('sceneType "cta"');
    expect(prompt.data).toContain('Educate Indian small-shop owners');
    expect(prompt.task).toContain('JSON only');
  });
});
