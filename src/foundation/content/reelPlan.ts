/**
 * The structured Reel plan produced by the Founder/Content Creator model and
 * validated before a single pixel is rendered.
 *
 * A plan is deliberately small and concrete: an objective, audience, hook,
 * scene-by-scene on-screen text / narration / visual direction / transition,
 * optional mock-DM demonstration content, a CTA, caption and an explicit
 * fictional-content disclosure whenever a mock interaction appears.
 *
 * The same schema is used to (1) validate the live model answer, (2) persist
 * the plan on the content item, and (3) render the multi-scene H.264 video.
 */

import { z } from 'zod';

export const REEL_SCENE_TYPES = [
  'hook',
  'context',
  'demo',
  'reveal',
  'benefit',
  'offer',
  'cta',
] as const;

export const REEL_TRANSITIONS = ['cut', 'fade', 'slide_up', 'slide_left'] as const;

export const REEL_PLAN_LIMITS = {
  minScenes: 3,
  maxScenes: 5,
  minSceneSeconds: 2,
  maxSceneSeconds: 6,
  minTotalSeconds: 6,
  maxTotalSeconds: 18,
  minFps: 24,
} as const;

const trimmed = (max: number) => z.string().trim().min(1).max(max);

export const reelMockDmSchema = z.object({
  contactName: trimmed(40),
  contactInitials: z.string().trim().min(1).max(3).optional(),
  incoming: trimmed(140),
  outgoing: trimmed(180).optional(),
  timeChip: trimmed(40).optional(),
  outgoingLabel: trimmed(30).optional(),
});

export const reelSceneSchema = z.object({
  durationSec: z.number().finite().min(REEL_PLAN_LIMITS.minSceneSeconds).max(REEL_PLAN_LIMITS.maxSceneSeconds),
  sceneType: z.enum(REEL_SCENE_TYPES),
  onScreenText: trimmed(160),
  narration: trimmed(240),
  visual: trimmed(200),
  transition: z.enum(REEL_TRANSITIONS).default('fade'),
  mockDm: reelMockDmSchema.optional(),
});

export const reelPlanSchema = z
  .object({
    businessObjective: trimmed(300),
    targetAudience: trimmed(200),
    hook: trimmed(160),
    durationSec: z
      .number()
      .finite()
      .min(REEL_PLAN_LIMITS.minTotalSeconds)
      .max(REEL_PLAN_LIMITS.maxTotalSeconds),
    scenes: z
      .array(reelSceneSchema)
      .min(REEL_PLAN_LIMITS.minScenes)
      .max(REEL_PLAN_LIMITS.maxScenes),
    callToAction: trimmed(60),
    caption: z.string().trim().min(1).max(2200),
    fictionalDisclosure: z.string().trim().max(220).nullable().optional(),
  })
  .superRefine((plan, ctx) => {
    const total = plan.scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
    if (total < REEL_PLAN_LIMITS.minTotalSeconds || total > REEL_PLAN_LIMITS.maxTotalSeconds) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scenes'],
        message: `Scene durations must total ${REEL_PLAN_LIMITS.minTotalSeconds}-${REEL_PLAN_LIMITS.maxTotalSeconds} seconds (got ${total.toFixed(2)}).`,
      });
    }
    if (Math.abs(total - plan.durationSec) > 1.5) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['durationSec'],
        message: `durationSec (${plan.durationSec}) must match the scene total (${total.toFixed(2)}).`,
      });
    }
    const last = plan.scenes[plan.scenes.length - 1];
    if (!last || last.sceneType !== 'cta') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scenes'],
        message: 'The last scene must have sceneType "cta".',
      });
    }
    const hasMockDm = plan.scenes.some((scene) => scene.mockDm !== undefined);
    if (hasMockDm && (typeof plan.fictionalDisclosure !== 'string' || plan.fictionalDisclosure.trim() === '')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fictionalDisclosure'],
        message: 'A reel with a mock DM must carry a non-blank fictionalDisclosure.',
      });
    }
  });

export type ReelPlan = z.infer<typeof reelPlanSchema>;
export type ReelScene = z.infer<typeof reelSceneSchema>;
export type ReelMockDm = z.infer<typeof reelMockDmSchema>;

/** Stored plan: the validated plan plus optional idempotency metadata. */
export type StoredReelPlan = ReelPlan & { requestId?: string };

/** The plan as persisted/rendered after normalisation (scene-total duration). */
export function normalizeReelPlan(plan: ReelPlan): ReelPlan {
  const total = plan.scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
  return {
    ...plan,
    durationSec: Math.round(total * 1000) / 1000,
    scenes: plan.scenes.map((scene) => ({ ...scene })),
  };
}

export type ReelPlanParseResult =
  | { ok: true; plan: ReelPlan }
  | { ok: false; code: 'REEL_PLAN_INVALID'; message: string; issues: string[] };

/** Extract the JSON object from a model answer that may be fenced with ```json. */
export function extractJsonObject(text: string): unknown | null {
  if (typeof text !== 'string') return null;
  const trimmedText = text.trim();
  const withoutFence = trimmedText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = withoutFence.indexOf('{');
  const end = withoutFence.lastIndexOf('}');
  const candidate = start >= 0 && end > start ? withoutFence.slice(start, end + 1) : withoutFence;
  try {
    return JSON.parse(candidate);
  } catch {
    return null;
  }
}

export function parseReelPlanAnswer(text: string): ReelPlanParseResult {
  const raw = extractJsonObject(text);
  if (raw === null) {
    return {
      ok: false,
      code: 'REEL_PLAN_INVALID',
      message: 'The model did not return a JSON reel plan.',
      issues: ['not_json'],
    };
  }
  // Some models wrap the plan as { plan: {...} } or { reelPlan: {...} }.
  const record = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const candidate =
    record && !('scenes' in record) && record['reelPlan'] !== undefined
      ? record['reelPlan']
      : record && !('scenes' in record) && record['plan'] !== undefined
        ? record['plan']
        : raw;
  const parsed = reelPlanSchema.safeParse(candidate);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 8).map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'plan';
      return `${path}: ${issue.message}`;
    });
    return {
      ok: false,
      code: 'REEL_PLAN_INVALID',
      message: `The reel plan did not pass validation (${issues[0] ?? 'invalid shape'}).`,
      issues,
    };
  }
  return { ok: true, plan: normalizeReelPlan(parsed.data) };
}

export type ReelPlanPromptInput = {
  projectName: string;
  niche: string;
  objective: string;
  audienceHint?: string;
};

export type ReelPlanPrompt = { system: string; data: string; task: string };

/**
 * The live-model prompt. It fixes the JSON shape and the editorial guardrails;
 * the model never names prices, links, credentials or fake results.
 */
export function buildReelPlanPrompt(input: ReelPlanPromptInput): ReelPlanPrompt {
  const system = [
    'You are the Content Creator for a one-person Indian business. You turn a business objective into one short vertical Instagram Reel plan.',
    '',
    'Return JSON only. No markdown, no commentary. The exact shape is:',
    '{"businessObjective":"...","targetAudience":"...","hook":"...","durationSec":14,"scenes":[',
    '  {"durationSec":3,"sceneType":"hook","onScreenText":"...","narration":"...","visual":"...","transition":"fade"},',
    '  {"durationSec":6,"sceneType":"demo","onScreenText":"...","narration":"...","visual":"...","transition":"slide_up","mockDm":{"contactName":"Maya Boutique","incoming":"Hi, price for this kurti?","outgoing":"Hi! This kurti is Rs 899. Want the available sizes?","timeChip":"2 hours later..."}},',
    '  {"durationSec":4,"sceneType":"cta","onScreenText":"...","narration":"...","visual":"...","transition":"fade"}',
    '],"callToAction":"DM SAMPLE","caption":"...","fictionalDisclosure":"Fictional shop example. Replies must match your real stock, prices & policies."}',
    '',
    'Hard rules:',
    '- 3 to 5 scenes. The first scene is sceneType "hook". The last scene is sceneType "cta" and its onScreenText invites the callToAction.',
    '- Each scene is 2 to 6 seconds; scene durations must total 10 to 18 seconds and match durationSec (within 1.5s).',
    '- sceneType is one of: hook, context, demo, reveal, benefit, offer, cta.',
    '- transition is one of: cut, fade, slide_up, slide_left.',
    '- onScreenText is short, high-contrast text readable with sound off (max ~70 characters; max 160).',
    '- narration is the spoken line for that scene, written as natural simple English or Hinglish (max 220 characters).',
    '- visual describes what the renderer should show in plain words (max 180 characters). The renderer paints typography and mock DM cards; do not ask for photos or external footage.',
    '- mockDm is optional and only for a demo/context scene that shows a clearly fictional customer chat. If any scene has mockDm, fictionalDisclosure MUST be non-blank. Never present a mock chat as a real customer testimonial.',
    '- Never invent prices, discounts, guarantees, customer counts, results or testimonials. Use placeholders or illustrative language. A demo reply may mention an example price only if the business objective supplies it; otherwise keep it generic.',
    '- No politics, religion, medical or financial advice, or anything unlawful.',
    '- caption is the Instagram caption for this Reel (max 2200 chars), plain language, with one clear next step.',
    '- callToAction is the exact short action, e.g. "DM SAMPLE".',
    '- Avoid claims that cannot be checked. If the objective includes a claim, keep it as the objective, not as a proven fact.',
  ].join('\n');

  const data = [
    `Project: ${input.projectName}`,
    `Niche: ${input.niche}`,
    `Business objective: ${input.objective}`,
    input.audienceHint ? `Audience hint: ${input.audienceHint}` : 'Audience: infer the specific Indian small-business owner this objective addresses.',
    '',
    'No external links, no real customer names, no real testimonial. Keep it useful and concrete.',
  ].join('\n');

  const task = [
    'Write the best 10-18 second Reel plan for this objective.',
    'Make the first scene earn attention, the middle scene show one useful thing, and the last scene ask for the callToAction.',
    'Return JSON only, exactly the shape above.',
  ].join('\n');

  return { system, data, task };
}

/** Prompt used by the quality evaluator so the same live model scores the plan. */
export function buildReelEvaluationPrompt(input: {
  objective: string;
  hook: string;
  caption: string;
  callToAction: string;
  scenes: ReelScene[];
}): ReelPlanPrompt {
  const system = [
    'You are a strict content quality reviewer. Score an Instagram Reel plan on five criteria from 0 to 1.',
    'Return JSON only: {"criteria":{"hook":0.0,"relevance":0.0,"brand":0.0,"quality":0.0,"cta":0.0},"reasons":["short reason"]}.',
    'hook = first scene stops the target audience from scrolling.',
    'relevance = speaks directly to the target audience and objective.',
    'brand = honest, respectful, no hype, no fake claims or testimonials.',
    'quality = clear, specific, readable with sound off, well-paced scenes.',
    'cta = one unmistakable action.',
    'Give low scores when the plan is generic, cluttered, misleading or lacks a clear CTA. Be honest and strict.',
  ].join('\n');
  const data = [
    `Objective: ${input.objective}`,
    `Hook: ${input.hook}`,
    `Call to action: ${input.callToAction}`,
    `Caption: ${input.caption}`,
    'Scenes:',
    ...input.scenes.map(
      (scene, index) =>
        `${index + 1}. [${scene.sceneType}, ${scene.durationSec}s] on-screen: ${scene.onScreenText} | narration: ${scene.narration}${scene.mockDm ? ` | mock DM: ${scene.mockDm.incoming} -> ${scene.mockDm.outgoing ?? ''}` : ''}`,
    ),
  ].join('\n');
  const task = 'Score the plan. Return JSON only.';
  return { system, data, task };
}
