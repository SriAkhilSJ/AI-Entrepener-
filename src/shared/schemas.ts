/**
 * Zod schemas for every boundary payload (tech-stack-decisions: "Zod at every
 * boundary"). A route parses with one of these before touching the database,
 * so no unvalidated shape reaches a query.
 */

import { z } from 'zod';

/**
 * C4's refusal — what `enqueue` hands back when the draft moment refuses a draft.
 *
 * The agreed shape is `{refused: true, rule, plainReason}`. The three `Failure`
 * fields travel with it (`code`, `message`, `retryable`) because every boundary in
 * this app answers in one failure shape; `message` carries the same sentence as
 * `plainReason`, so a caller that only knows `Failure` still shows the right words.
 * This is the schema u3 reads: `plainReason`, spelled exactly like this.
 */
export const ruleRefusalSchema = z.object({
  refused: z.literal(true),
  rule: z.string().min(1),
  plainReason: z.string().min(1),
  code: z.string().min(1),
  message: z.string().min(1),
  retryable: z.boolean(),
});
export type RuleRefusal = z.infer<typeof ruleRefusalSchema>;

export const claimSchema = z.object({
  text: z.string().min(1),
  /** A publisher name plus a link, or a document id (R7). */
  sourceRef: z.string().min(1),
});
export type Claim = z.infer<typeof claimSchema>;

export const listingSchema = z.object({
  format: z.enum(['pdf_guide', 'ebook', 'prompt_pack', 'course']),
  title: z.string().min(1),
  price: z.number().int().positive(),
  brief: z.string().min(1),
  body: z.string().min(1),
  imageRef: z.string().min(1).optional(),
  caption: z.string().min(1),
});
export type Listing = z.infer<typeof listingSchema>;

export const linkSchema = z.object({
  url: z.string().url(),
  platform: z.string().min(1),
});
export type Link = z.infer<typeof linkSchema>;

export const planChangeSchema = z.object({
  moreOf: z.string().min(1),
  stopDoing: z.string().min(1),
  tryInstead: z.string().min(1),
  evidence: z.string().min(1),
});
export type PlanChange = z.infer<typeof planChangeSchema>;

export const queueKindSchema = z.enum(['post', 'reply', 'listing', 'link', 'plan_change']);
export type QueueKind = z.infer<typeof queueKindSchema>;

/** C4 — u3 offers a draft. */
export const enqueueSchema = z
  .object({
    kind: queueKindSchema,
    body: z.string().min(1),
    hashtags: z.array(z.string()).optional(),
    imageRef: z.string().min(1).optional(),
    commentRef: z.string().min(1).optional(),
    reason: z.string().min(1),
    claims: z.array(claimSchema).default([]),
    playbookEntryId: z.string().min(1).optional(),
    testingNew: z.literal(true).optional(),
    listing: listingSchema.optional(),
    link: linkSchema.optional(),
    planChange: planChangeSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'plan_change') {
      if (!value.planChange) {
        ctx.addIssue({ code: 'custom', path: ['planChange'], message: 'a plan change carries its four lines' });
      }
      return;
    }
    const hasPlaybook = value.playbookEntryId !== undefined;
    const isTesting = value.testingNew === true;
    if (hasPlaybook === isTesting) {
      ctx.addIssue({
        code: 'custom',
        path: ['playbookEntryId'],
        message: 'exactly one of playbookEntryId or testingNew is required',
      });
    }
    if (value.kind === 'listing' && !value.listing) {
      ctx.addIssue({ code: 'custom', path: ['listing'], message: 'a listing carries its product detail' });
    }
    if (value.kind === 'link' && !value.link) {
      ctx.addIssue({ code: 'custom', path: ['link'], message: 'a link carries its url and platform' });
    }
  });
export type EnqueueInput = z.infer<typeof enqueueSchema>;

/** The owner's actions on the queue (C14, C13, C18). */
export const approveActionSchema = z.object({
  action: z.literal('approve'),
  queueItemId: z.string().uuid(),
  scheduledFor: z.coerce.date(),
});

export const editActionSchema = z.object({
  action: z.literal('edit'),
  queueItemId: z.string().uuid(),
  body: z.string().min(1),
});

export const rejectActionSchema = z.object({
  action: z.literal('reject'),
  queueItemId: z.string().uuid(),
  reason: z.string().min(1),
});

export const reapproveActionSchema = z.object({
  action: z.literal('reapprove'),
  queueItemId: z.string().uuid(),
  scheduledFor: z.coerce.date(),
});

export const resolveUnknownActionSchema = z.object({
  action: z.literal('resolveUnknown'),
  queueItemId: z.string().uuid(),
  posted: z.boolean(),
  scheduledFor: z.coerce.date().optional(),
});

export const queueActionSchema = z.discriminatedUnion('action', [
  approveActionSchema,
  editActionSchema,
  rejectActionSchema,
  reapproveActionSchema,
  resolveUnknownActionSchema,
]);
export type QueueAction = z.infer<typeof queueActionSchema>;

/** Settings screens (C13, C18). */
export const settingsActionSchema = z.union([
  z.object({ action: z.literal('setNiche'), niche: z.string().min(1) }),
  z.object({ action: z.literal('setDailyTokenCap'), dailyTokenCap: z.number().int().min(1000) }),
  z.object({ action: z.literal('pause'), reason: z.string().min(1) }),
  z.object({ action: z.literal('resume') }),
]);
export type SettingsAction = z.infer<typeof settingsActionSchema>;

/** Sign in / sign out. */
export const authActionSchema = z.union([
  z.object({
    action: z.literal('signin'),
    email: z.string().email(),
    password: z.string().min(1),
  }),
  z.object({ action: z.literal('signout') }),
]);
export type AuthAction = z.infer<typeof authActionSchema>;

/** C2 — u2 reports the result of one attempt. Exactly one of post id or failure. */
export const publishResultSchema = z
  .object({
    queueItemId: z.string().uuid(),
    attemptId: z.string().uuid(),
    ok: z.boolean(),
    platformPostId: z.string().min(1).optional(),
    failure: z
      .object({
        code: z.string().min(1),
        message: z.string().min(1),
        retryable: z.boolean(),
      })
      .optional(),
    at: z.coerce.date(),
  })
  .superRefine((value, ctx) => {
    const named = [value.platformPostId !== undefined, value.failure !== undefined].filter(Boolean).length;
    if (named !== 1) {
      ctx.addIssue({ code: 'custom', path: ['failure'], message: 'exactly one of platformPostId or failure' });
    }
  });
export type PublishResultInput = z.infer<typeof publishResultSchema>;

/** C21 — facts read from the platform. */
export const platformFactSchema = z.object({
  eventId: z.string().min(1),
  kind: z.enum(['comment', 'reach_snapshot']),
  payload: z.record(z.unknown()),
  at: z.coerce.date(),
});

/** C7 — money facts. */
export const saleFactSchema = z.object({
  eventId: z.string().min(1),
  kind: z.enum(['sale', 'delivery', 'refund', 'click_out']),
  saleId: z.string().min(1).optional(),
  productRef: z.string().min(1).optional(),
  postRef: z.string().min(1).optional(),
  platform: z.string().min(1).optional(),
  amount: z.number().int(),
  deliveryState: z.enum(['delivered', 'undelivered']).optional(),
  at: z.coerce.date(),
});

/** C16 — per-post visits. */
export const visitFactSchema = z.object({
  eventId: z.string().min(1),
  postRef: z.string().min(1),
  visits: z.number().int().min(0),
  at: z.coerce.date(),
});

/** C22 — model usage. */
export const usageFactSchema = z.object({
  eventId: z.string().min(1),
  at: z.coerce.date(),
  tokensIn: z.number().int().min(0),
  tokensOut: z.number().int().min(0),
  runId: z.string().min(1).optional(),
});

/** C12 — an activity line. */
export const activityEntrySchema = z.object({
  at: z.coerce.date(),
  actor: z.enum(['ai', 'owner', 'clock', 'system']),
  action: z.string().min(1),
  runId: z.string().min(1).optional(),
  itemRef: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
  supersedesEntryId: z.string().min(1).optional(),
});

/** C6d — the product record, written once the product passed its guardrail. */
export const productRecordSchema = z.object({
  queueItemId: z.string().uuid(),
  productId: z.string().min(1),
  fileRef: z.string().min(1),
  buyUrl: z.string().url(),
  title: z.string().min(1),
  format: z.enum(['pdf_guide', 'ebook', 'prompt_pack', 'course']),
  price: z.number().int().positive(),
  guardrailPassed: z.literal(true),
});
