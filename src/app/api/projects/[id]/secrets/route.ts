/**
 * GET / PUT / DELETE /api/projects/[id]/secrets — the credentials (C3, §W6).
 *
 * The one rule that shapes every answer here: **a value never leaves**, and
 * **another owner's project is not reachable**. GET returns metadata (which kinds
 * exist, their key version and when they were last written), PUT takes a value and
 * answers with the same metadata, DELETE says whether there was one to remove. There
 * is no read path at all — `getSecret` exists for the server's own calls (publishing,
 * checkout), and it returns a `SecretValue` that throws if anyone tries to serialise
 * it.
 *
 * The owner travels with the project id into every store call, which confirms the
 * project belongs to the signed-in owner before it reads or writes anything. The
 * boundary is in the store, so this route cannot forget it.
 *
 * The refusal is `SecretMissing` when a caller asks to read something this route
 * cannot give, which is also the sentence that names the Settings row to fix.
 */

import { z } from 'zod';

import { readJson, jsonResponse } from '@/foundation/auth/request';
import { secretKindValue } from '@/foundation/db/schema';
import { listSecrets, putSecret, removeSecret } from '@/foundation/secret/store';
import { guard, refusalFor } from '../../shared';

export const dynamic = 'force-dynamic';

const kindSchema = z.enum(secretKindValue.enumValues);

const putBody = z
  .object({
    kind: kindSchema,
    value: z.string().min(1),
  })
  .strict();

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await guard(request);
  if (!access.ok) return access.response;

  const { id } = await params;
  const owner = { ownerId: access.owner.ownerId, projectId: id };
  try {
    const secrets = await listSecrets(access.db, owner);
    return jsonResponse({ ok: true, secrets });
  } catch (error) {
    return refusalFor(error, 'u1.projects.secrets_failed');
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const { id } = await params;
  const payload = await readJson(request);
  if (!payload.ok) return refusalFor(new TypeError('the body is not JSON'), 'u1.projects.secrets_failed');

  const parsed = putBody.safeParse(payload.value);
  if (!parsed.success) {
    return refusalFor(
      new TypeError(parsed.error.issues[0]?.message ?? 'the body is not a credential'),
      'u1.projects.secrets_failed',
    );
  }

  try {
    const saved = await putSecret(
      access.db,
      { ownerId: access.owner.ownerId, projectId: id },
      parsed.data.kind,
      parsed.data.value,
    );
    return jsonResponse({ ok: true, secret: saved });
  } catch (error) {
    return refusalFor(error, 'u1.projects.secrets_failed');
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await guard(request, { write: true });
  if (!access.ok) return access.response;

  const { id } = await params;
  const parsed = kindSchema.safeParse(new URL(request.url).searchParams.get('kind'));
  if (!parsed.success) {
    return refusalFor(new TypeError('kind must be instagram_token, payment_key or provider_key'), 'u1.projects.secrets_failed');
  }

  try {
    const removed = await removeSecret(access.db, { ownerId: access.owner.ownerId, projectId: id }, parsed.data);
    return jsonResponse({ ok: true, kind: parsed.data, removed });
  } catch (error) {
    return refusalFor(error, 'u1.projects.secrets_failed');
  }
}
