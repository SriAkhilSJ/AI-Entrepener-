/**
 * The model's answer, parsed with zod (u3-mind, security-design §1, S32).
 *
 * The model writes text, hashtags, an image brief, a reason and a source. It
 * never writes a price, an id or a queue state: those come from the database or
 * from code, so a shape that carries one is not in these schemas at all.
 *
 * A listing still names its `format`; that is what selects the code-owned price
 * rung (see `drafts.ts`). A `price` the model invents is dropped with the rest of
 * its unknown fields, and nothing reads it.
 *
 * A malformed answer is a `nothing` run with one sentence, never a crash
 * (functional-spec §7).
 */

import { z } from 'zod';

export const draftClaimSchema = z.object({
  /** The sentence that states the fact. */
  text: z.string().min(1),
  /** The named publisher: "The Hindu", "RBI". Never "studies". */
  publisher: z.string().min(1),
  /** The page the claim can be checked on. */
  link: z.string().min(1),
});
export type DraftClaim = z.infer<typeof draftClaimSchema>;

const baseDraft = {
  reason: z.string().min(1),
  claims: z.array(draftClaimSchema).default([]),
};

export const postDraftSchema = z.object({
  kind: z.literal('post'),
  caption: z.string(),
  hashtags: z.array(z.string()).default([]),
  imageBrief: z.string(),
  ...baseDraft,
});

export const replyDraftSchema = z.object({
  kind: z.literal('reply'),
  body: z.string(),
  hashtags: z.array(z.string()).default([]),
  /** The u1 comment row this answers; the prompt supplies the only valid ids. */
  commentId: z.string(),
  ...baseDraft,
});

export const listingDraftSchema = z.object({
  kind: z.literal('listing'),
  caption: z.string(),
  body: z.string(),
  /** The product kind. It selects the price rung in code; it is not a price. */
  format: z.enum(['pdf_guide', 'ebook', 'prompt_pack', 'course']),
  title: z.string(),
  brief: z.string(),
  imageBrief: z.string(),
  ...baseDraft,
});

export const linkDraftSchema = z.object({
  kind: z.literal('link'),
  body: z.string(),
  url: z.string(),
  /** Who pays: the affiliate platform. BR2.4 drops an item without it. */
  payer: z.string(),
  ...baseDraft,
});

export const draftSchema = z.discriminatedUnion('kind', [
  postDraftSchema,
  replyDraftSchema,
  listingDraftSchema,
  linkDraftSchema,
]);
export type ModelDraft = z.infer<typeof draftSchema>;

export const modelAnswerSchema = z.object({
  /** Why these drafts, in one sentence; the run's note uses it when empty. */
  note: z.string().optional(),
  drafts: z.array(draftSchema).default([]),
});
export type ModelAnswer = z.infer<typeof modelAnswerSchema>;

/** Parses raw model text. `null` means "not the shape we asked for". */
export function parseModelAnswer(text: string): ModelAnswer | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = modelAnswerSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
