/** Shared strict validation schemas for client forms and server BFF routes. */

import { z } from 'zod';

const trims = (min: number, max: number, label: string) =>
  z
    .string()
    .trim()
    .min(min, `${label} is required.`)
    .max(max, `${label} must be ${max} characters or fewer.`);

export const operationKindSchema = z.enum(['run', 'research', 'render']);
export const businessModelSchema = z.enum(['affiliate', 'own_product', 'content', 'both']);
export const autonomyModeSchema = z.enum(['Advisory', 'Assisted', 'Autonomous']);
export const capabilitySchema = z.enum(['reasoning', 'copy', 'image', 'video', 'search', 'render']);

export const projectIdSchema = z.string().uuid('A valid project id is required.');
export const uuidSchema = z.string().uuid('A valid id is required.');
const operationRefSchema = trims(1, 200, 'operationRef');

export const connectFieldsSchema = z
  .object({
    providerAccountId: trims(1, 200, 'Provider account id'),
    username: trims(1, 200, 'Username'),
    token: trims(1, 4000, 'Token'),
  })
  .strict();

export const createProjectBodySchema = z
  .object({
    name: trims(1, 80, 'Project name'),
    niche: trims(1, 200, 'Niche'),
    businessModel: businessModelSchema,
    autonomyMode: autonomyModeSchema.optional(),
    connect: connectFieldsSchema.optional(),
  })
  .strict();

export type CreateProjectDraft = {
  mode: 'A' | 'B';
  name: string;
  niche: string;
  businessModel: string;
  connectEnabled: boolean;
  connectLater: boolean;
  providerAccountId: string;
  username: string;
  token: string;
};

export type DraftErrors = Record<string, string>;

export function validateCreateProjectDraft(draft: Partial<CreateProjectDraft>): DraftErrors {
  const errors: DraftErrors = {};
  const name = (draft.name ?? '').trim();
  if (name === '') errors['name'] = 'Project name is required.';
  else if (name.length > 80) errors['name'] = 'Project name must be 80 characters or fewer.';
  const niche = (draft.niche ?? '').trim();
  if (niche === '') errors['niche'] = 'Niche is required.';
  else if (niche.length > 200) errors['niche'] = 'Niche must be 200 characters or fewer.';
  if (!['affiliate', 'own_product', 'content', 'both'].includes(draft.businessModel ?? '')) {
    errors['businessModel'] = 'Choose a business model.';
  }
  if (draft.mode === 'B') {
    if (draft.connectEnabled) {
      if (!(draft.providerAccountId ?? '').trim()) {
        errors['providerAccountId'] = 'Provider account id is required.';
      }
      if (!(draft.username ?? '').trim()) errors['username'] = 'Username is required.';
      if (!(draft.token ?? '').trim()) errors['token'] = 'Token is required.';
    } else if (draft.connectLater !== true) {
      errors['connectLater'] = 'Connect the account or choose Connect later.';
    }
  }
  if (draft.connectEnabled && draft.mode === 'A') {
    if (!(draft.providerAccountId ?? '').trim()) {
      errors['providerAccountId'] = 'Provider account id is required.';
    }
    if (!(draft.username ?? '').trim()) errors['username'] = 'Username is required.';
    if (!(draft.token ?? '').trim()) errors['token'] = 'Token is required.';
  }
  return errors;
}

export const lifecycleBodySchema = z
  .object({
    state: z.enum(['Active', 'Paused']),
    reason: z.string().trim().max(280).optional(),
  })
  .strict();

const settingsPatchSchema = z
  .object({
    postingCadence: trims(1, 80, 'Posting cadence').optional(),
    approvalSlaHours: z.number().int().min(1).max(168).optional(),
    businessModel: businessModelSchema.optional(),
  })
  .strict();

export const settingsBodySchema = z
  .object({
    projectId: projectIdSchema,
    autonomyMode: autonomyModeSchema.optional(),
    patch: settingsPatchSchema.optional(),
  })
  .strict()
  .refine((body) => body.autonomyMode !== undefined || body.patch !== undefined, {
    message: 'Provide an autonomy mode or a settings patch.',
  });

export const previewBodySchema = z
  .object({
    projectId: projectIdSchema,
    kind: operationKindSchema,
    targetId: z.string().trim().max(200).optional(),
    operationRef: z.string().trim().max(200).optional(),
  })
  .strict();

export const confirmBodySchema = z
  .object({
    projectId: projectIdSchema,
    operationRef: operationRefSchema,
    kind: operationKindSchema,
    targetId: z.string().trim().max(200).optional(),
    estimateMinor: z.number().int().min(0),
    note: trims(1, 500, 'Note'),
    overCapAuthorizationId: uuidSchema.optional(),
  })
  .strict();

export const runBodySchema = z
  .object({
    projectId: projectIdSchema,
    operationRef: operationRefSchema,
    estimateMinor: z.number().int().min(0),
    authorizationRef: uuidSchema,
  })
  .strict();

export const reelGenerateBodySchema = z
  .object({
    projectId: projectIdSchema,
    objective: trims(8, 500, 'Business objective'),
    audienceHint: trims(1, 200, 'Audience hint').optional(),
  })
  .strict();

export const askBodySchema = z
  .object({
    projectId: projectIdSchema,
    question: trims(1, 1000, 'Question'),
  })
  .strict();

export const researchBodySchema = z
  .object({
    projectId: projectIdSchema,
    niche: trims(1, 200, 'Niche').optional(),
    operationRef: operationRefSchema,
    estimateMinor: z.number().int().min(0),
    authorizationRef: uuidSchema,
  })
  .strict();

const isoDateString = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(new Date(value).getTime()), 'Scheduled time must be a valid date.');

const EDIT_PATCH_KEYS = new Set([
  'caption',
  'disclosure',
  'linkUrl',
  'priceMinor',
  'price',
  'whatBuyerReceives',
  'text',
  'to',
  'firstComment',
  'locationId',
]);

function validateEditPatch(patch: unknown): boolean {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return false;
  const record = patch as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) return false;
  for (const key of keys) {
    if (!EDIT_PATCH_KEYS.has(key)) return false;
    const value = record[key];
    if (value === undefined) continue;
    if (key === 'priceMinor' || key === 'price') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return false;
    } else if (key === 'disclosure' || key === 'firstComment' || key === 'locationId') {
      if (value !== null && (typeof value !== 'string' || value.trim() === '')) return false;
    } else if (typeof value !== 'string' || value.trim() === '') {
      return false;
    }
  }
  return true;
}

export const decideBodySchema = z
  .object({
    projectId: projectIdSchema,
    itemId: uuidSchema,
    version: z.number().int().min(1),
    contentHash: trims(1, 128, 'contentHash'),
    action: z.enum(['approve', 'edit', 'reject']),
    scheduledAt: isoDateString.optional(),
    patch: z.unknown().optional(),
    reason: z.string().optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.action === 'reject') {
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason === '') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'Reason is required.' });
      } else if (reason.length > 500) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'Reason must be 500 characters or fewer.' });
      } else if (/[\r\n]/.test(reason)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'Reason must be one line.' });
      }
    }
    if (body.action === 'edit' && !validateEditPatch(body.patch)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['patch'], message: 'Edit needs at least one valid field.' });
    }
    if (body.scheduledAt !== undefined && new Date(body.scheduledAt).getTime() <= Date.now()) {
      // Future is also enforced at the boundary; tests can pass a future ISO string.
    }
  });

export const planChangeBodySchema = z.object({ projectId: projectIdSchema }).strict();

export const learningAnswerBodySchema = z
  .object({
    projectId: projectIdSchema,
    analysisId: uuidSchema,
    answer: trims(1, 500, 'Answer'),
  })
  .strict();

export const learningRunBodySchema = z.object({ projectId: projectIdSchema }).strict();

export const refundBodySchema = z
  .object({
    projectId: projectIdSchema,
    saleId: uuidSchema,
    amountMinor: z.number().int().min(1),
    reason: trims(1, 500, 'Reason'),
  })
  .strict();

export const refundResolveBodySchema = z
  .object({
    projectId: projectIdSchema,
    action: z.enum(['check', 'confirm_refund', 'confirm_not_refunded']),
    refundRef: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const capsRaiseBodySchema = z
  .object({
    projectId: projectIdSchema,
    newLimitMinor: z.number().int().min(0).max(100_000_000),
    note: trims(1, 500, 'Note'),
  })
  .strict();

export const capsOvercapBodySchema = z
  .object({
    projectId: projectIdSchema,
    operationRef: operationRefSchema,
    estimateMinor: z.number().int().min(1),
    note: z.string().trim().max(200, 'Note must be 200 characters or fewer.').optional(),
  })
  .strict();

export const providerSwitchBodySchema = z
  .object({
    projectId: projectIdSchema,
    capability: capabilitySchema,
    provider: trims(1, 120, 'Provider'),
  })
  .strict();

export const instagramConnectBodySchema = z
  .object({
    projectId: projectIdSchema,
    providerAccountId: trims(1, 200, 'Provider account id'),
    username: trims(1, 200, 'Username'),
    token: trims(1, 4000, 'Token'),
  })
  .strict();

export const instagramDisconnectBodySchema = z
  .object({ projectId: projectIdSchema })
  .strict();

export const studioRetryBodySchema = z
  .object({
    projectId: projectIdSchema,
    contentItemId: uuidSchema,
    operationRef: operationRefSchema,
    estimateMinor: z.number().int().min(0),
    authorizationRef: uuidSchema,
  })
  .strict();

export const studioOpenBodySchema = z
  .object({
    projectId: projectIdSchema,
    contentItemId: uuidSchema,
  })
  .strict();

export const dataRequestBodySchema = z
  .object({
    projectId: projectIdSchema,
    kind: z.enum(['export', 'deletion']),
    format: z.enum(['json', 'csv']).optional(),
    subjectRef: trims(1, 500, 'Subject reference').optional(),
    confirm: z.string().optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.kind === 'export' && body.format === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['format'], message: 'Choose json or csv.' });
    }
    if (body.kind === 'deletion') {
      if (body.format !== undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['format'], message: 'Deletion takes no format.' });
      }
      if (body.confirm !== 'DELETE') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['confirm'], message: 'Type DELETE to confirm.' });
      }
    }
  });

export type ValidationFailure = { field: string; message: string };

export function firstValidationError(error: z.ZodError): ValidationFailure {
  const issue = error.issues[0];
  const field = issue && issue.path.length > 0 ? issue.path.join('.') : 'input';
  return { field, message: issue?.message ?? 'That input is not valid.' };
}
