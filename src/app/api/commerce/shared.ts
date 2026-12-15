/**
 * Shared route helpers for /api/commerce owner endpoints.
 * Owner session/CSRF come from guard(); strict Zod bodies reject unknown fields.
 */

import type { ZodType } from 'zod';
import { guard, type Guarded } from '@/app/api/projects/shared';
import { failureResponse, readJson } from '@/foundation/auth/request';
import { scope } from '@/foundation/db/tenancy';
import { requireOwnedProject } from '@/foundation/project/repo';
import { ContentError } from '@/foundation/content/contentRepo';
import { MissingProjectScope } from '@/foundation/db/tenancy';
import { ProjectNotFound } from '@/foundation/project/repo';
import { logger } from '@/shared/logger';
import {
  CommerceError,
  commerceHttpStatus,
  mapApprovalCode,
  requestFailureLogFields,
} from '@/foundation/commerce/errors';

export { guard };
export type { Guarded };

export async function readStrictBody<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  const parsed = await readJson(request);
  if (!parsed.ok) return { ok: false, response: failureResponse(parsed.error, 400) };
  const checked = schema.safeParse(parsed.value);
  if (!checked.success) {
    return {
      ok: false,
      response: failureResponse(
        { code: 'INVALID_INPUT', message: 'The request is not valid.', retryable: false },
        400,
      ),
    };
  }
  return { ok: true, value: checked.data };
}

export function invalidInputResponse(): Response {
  return failureResponse(
    { code: 'INVALID_INPUT', message: 'The request is not valid.', retryable: false },
    400,
  );
}

export async function ownedProjectId(db: Parameters<typeof requireOwnedProject>[0], ownerId: string, raw: unknown): Promise<string> {
  const projectId = await requireOwnedProject(db, ownerId, typeof raw === 'string' ? raw : '');
  return scope(projectId).projectId;
}

export function commerceRefusal(error: unknown, event: string): Response {
  if (error instanceof CommerceError) {
    return failureResponse(
      { code: error.code, message: error.message, retryable: error.retryable },
      commerceHttpStatus(error.code),
    );
  }
  if (error instanceof ContentError) {
    const code = mapApprovalCode(error.code);
    return failureResponse(
      { code, message: error.message, retryable: false },
      commerceHttpStatus(code),
    );
  }
  if (error instanceof ProjectNotFound) {
    return failureResponse({ code: 'NOT_FOUND', message: error.message, retryable: false }, 404);
  }
  if (error instanceof MissingProjectScope) {
    return failureResponse({ code: 'INVALID_INPUT', message: error.message, retryable: false }, 400);
  }
  if (error instanceof TypeError) {
    return failureResponse(
      { code: 'INVALID_INPUT', message: 'The request is not valid.', retryable: false },
      400,
    );
  }
  void event;
  logger.error('shop.request_failed', requestFailureLogFields('commerce_owner_route'));
  return failureResponse(
    {
      code: 'DELIVERY_UNAVAILABLE',
      message: 'The commerce service is not available right now. Try again in a moment.',
      retryable: true,
    },
    503,
  );
}
