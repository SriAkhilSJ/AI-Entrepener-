/**
 * C12 Instagram webhook intake: raw-body HMAC-SHA256, project resolution from
 * the account id before any write, deterministic event keys, atomic duplicate
 * handling and portfolio-level audit for unresolved-account/signature refusals.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { appendAudit } from '../audit/writer';
import { transaction, type Db, type Tx } from '../db/client';
import type { MetricsPort } from '../brain/metricsPort';
import { comments, webhookEvents, type WebhookField } from '../db/u5-schema';
import { scope } from '../db/tenancy';
import { canonicalStringify } from '../../shared/contracts/v1';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { findProjectByProviderAccountId } from './connection';
import { recordInboundDm } from './dm';
import { InstagramError } from './errors';
import { asRecord, requireSha256 } from './repo';

type Handle = Db | Tx;

export type WebhookOptions = {
  appSecret?: string;
  now?: () => Date;
  logger?: Logger;
  metricsPort?: MetricsPort;
};

export type WebhookResult = {
  status: number;
  body: Record<string, unknown>;
  outcome:
    | 'accepted'
    | 'duplicate'
    | 'bad_signature'
    | 'unknown_account'
    | 'unpermitted'
    | 'invalid_body';
};

const ALLOWED_FIELDS: readonly WebhookField[] = ['comments', 'messages', 'mentions'];

export function verifyInstagramSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader, 'utf8');
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function webhookEventKey(input: {
  projectId: string;
  entryId: string;
  field: WebhookField;
  value: Record<string, unknown>;
  entryTime: unknown;
}): string {
  const valueId = typeof input.value.id === 'string' ? input.value.id : String(input.value.id ?? '');
  const verbRaw =
    input.value.verb ?? input.value.action ?? input.value.event ?? input.value.change_type ?? '';
  const verb = typeof verbRaw === 'string' ? verbRaw.trim().toLowerCase() : '';
  const time = input.entryTime === undefined || input.entryTime === null ? '' : String(input.entryTime);
  const preimage = `ig-webhook:v1:${input.projectId}:${input.entryId}:${input.field}:${valueId}:${verb}:${time}:${canonicalStringify(input.value)}`;
  return requireSha256(preimage);
}

function entryDate(entryTime: unknown, fallback: Date): Date {
  if (typeof entryTime === 'number' && Number.isFinite(entryTime)) {
    const ms = entryTime > 1e12 ? entryTime : entryTime * 1000;
    const date = new Date(ms);
    if (!Number.isNaN(date.getTime())) return date;
  }
  if (typeof entryTime === 'string') {
    const date = new Date(entryTime);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return fallback;
}

export async function handleInstagramWebhook(
  db: Db,
  request: Request,
  options: WebhookOptions,
): Promise<WebhookResult> {
  const now = options.now ?? (() => new Date());
  const at = now();
  const logger = options.logger ?? sharedLogger;
  const appSecret = options.appSecret ?? process.env.META_APP_SECRET ?? process.env.INSTAGRAM_APP_SECRET ?? '';

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return { status: 400, body: { ok: false, code: 'INVALID_INPUT' }, outcome: 'invalid_body' };
  }
  const signature = request.headers.get('x-hub-signature-256');
  if (!verifyInstagramSignature(rawBody, signature, appSecret)) {
    await appendAudit(db, {
      projectId: null,
      actor: 'system',
      action: 'instagram.webhook_refused',
      subjectKind: 'webhook_security',
      subjectId: 'signature_failure',
      details: { outcome: 'bad_signature', status: 401 },
      occurredAt: at,
    });
    logger.warn('instagram.webhook', {
      outcome: 'bad_signature',
      status: 401,
      field: null,
      providerEventId: null,
    });
    return { status: 401, body: { ok: false, code: 'BAD_SIGNATURE' }, outcome: 'bad_signature' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch {
    return { status: 400, body: { ok: false, code: 'INVALID_BODY' }, outcome: 'invalid_body' };
  }
  const body = asRecord(parsed);
  const entries = Array.isArray(body.entry) ? body.entry : [];
  let accepted = 0;
  let duplicate = 0;

  for (const rawEntry of entries) {
    const entry = asRecord(rawEntry);
    const entryId = typeof entry.id === 'string' ? entry.id : '';
    if (entryId === '') {
      return { status: 404, body: { ok: false, code: 'UNKNOWN_ACCOUNT' }, outcome: 'unknown_account' };
    }
    const connection = await findProjectByProviderAccountId(db, entryId);
    if (!connection) {
      const hash = requireSha256(entryId).slice(0, 16);
      await appendAudit(db, {
        projectId: null,
        actor: 'system',
        action: 'instagram.webhook_refused',
        subjectKind: 'webhook_security',
        subjectId: `unknown_account:${hash}`,
        details: { outcome: 'unknown_account', status: 404 },
        occurredAt: at,
      });
      logger.warn('instagram.webhook', {
        outcome: 'unknown_account',
        status: 404,
        field: null,
        providerEventId: null,
      });
      return { status: 404, body: { ok: false, code: 'UNKNOWN_ACCOUNT' }, outcome: 'unknown_account' };
    }
    const projectId = connection.projectId;
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const rawChange of changes) {
      const change = asRecord(rawChange);
      const fieldRaw = change.field;
      if (typeof fieldRaw !== 'string' || !(ALLOWED_FIELDS as readonly string[]).includes(fieldRaw)) {
        return { status: 400, body: { ok: false, code: 'UNPERMITTED_FIELD' }, outcome: 'unpermitted' };
      }
      const field = fieldRaw as WebhookField;
      const value = asRecord(change.value);
      if (typeof value.id !== 'string' || value.id.trim() === '') {
        return { status: 400, body: { ok: false, code: 'INVALID_BODY' }, outcome: 'invalid_body' };
      }
      const valueId = value.id.trim();
      const providerEventId = webhookEventKey({
        projectId,
        entryId,
        field,
        value,
        entryTime: entry.time,
      });
      const result = await transaction(async (tx) => {
        const [eventRow] = await tx
          .insert(webhookEvents)
          .values({
            projectId,
            providerEventId,
            field,
            receivedAt: at,
          })
          .onConflictDoNothing({
            target: [webhookEvents.projectId, webhookEvents.providerEventId],
          })
          .returning();
        if (!eventRow) {
          return { duplicate: true as const };
        }
        if (field === 'comments' || field === 'mentions') {
          const from = asRecord(value.from);
          const media = asRecord(value.media);
          const [commentRow] = await tx
            .insert(comments)
            .values({
              projectId,
              providerCommentId: valueId,
              providerMediaId: typeof media.id === 'string' ? media.id : null,
              publicationId: null,
              authorRef: typeof from.id === 'string' && from.id !== '' ? from.id : 'unknown',
              text: typeof value.text === 'string' ? value.text : '',
              kind: field === 'mentions' ? 'mention' : 'comment',
              postedAt: entryDate(entry.time, at),
              receivedAt: at,
              state: 'New',
            })
            .onConflictDoNothing({
              target: [comments.projectId, comments.providerCommentId],
            })
            .returning();
          if (commentRow && options.metricsPort) {
            await options.metricsPort.recordFact({
              factId: requireSha256(`fact:ig-comment:v1:${commentRow.commentId}`),
              projectId: scope(projectId).projectId,
              kind: 'comment',
              occurredAt: at.toISOString(),
              payload: { commentId: commentRow.commentId, kind: commentRow.kind },
            });
          }
        } else if (field === 'messages') {
          const from = asRecord(value.from);
          const participantRef =
            typeof from.id === 'string' && from.id.trim() !== '' ? from.id.trim() : 'unknown';
          await recordInboundDm(tx, projectId, {
            providerMessageId: valueId,
            participantRef,
            text: typeof value.text === 'string' ? value.text : '',
            at: entryDate(entry.time, at),
          });
        }
        await tx
          .update(webhookEvents)
          .set({ processedAt: at })
          .where(
            and(
              eq(webhookEvents.projectId, projectId),
              eq(webhookEvents.eventId, eventRow.eventId),
            ),
          );
        await appendAudit(tx as unknown as Db, {
          projectId: scope(projectId).projectId,
          actor: 'system',
          action: 'instagram.webhook_accepted',
          subjectKind: 'webhook',
          subjectId: providerEventId,
          details: { field, outcome: 'accepted' },
          occurredAt: at,
        });
        return { duplicate: false as const };
      });
      if (result.duplicate) duplicate += 1;
      else accepted += 1;
      logger.info('instagram.webhook', {
        projectId,
        field,
        providerEventId,
        outcome: result.duplicate ? 'duplicate' : 'accepted',
        status: 200,
      });
    }
  }

  return {
    status: 200,
    body: { ok: true, processed: accepted, duplicates: duplicate },
    outcome: accepted > 0 ? 'accepted' : 'duplicate',
  };
}

export async function markCommentState(
  db: Handle,
  rawProjectId: string,
  providerCommentId: string,
  state: 'Reviewed' | 'Replied' | 'Ignored',
): Promise<void> {
  const projectId = scope(rawProjectId).projectId;
  await db
    .update(comments)
    .set({ state })
    .where(
      and(eq(comments.projectId, projectId), eq(comments.providerCommentId, providerCommentId)),
    );
}

export function assertWebhookError(error: unknown): never {
  if (error instanceof InstagramError) throw error;
  throw error;
}
