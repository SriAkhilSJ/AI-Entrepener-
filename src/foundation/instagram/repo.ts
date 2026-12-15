/**
 * Project-scoped U5 repository. Every query starts from scope(projectId).
 */

import { createHash } from 'node:crypto';
import { and, desc, eq, lt, or, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import {
  comments,
  conversations,
  dmMessages,
  insightSnapshots,
  publications,
  webhookEvents,
  type CommentRow,
  type ConversationOutcome,
  type ConversationRow,
  type ConversationState,
  type DmMessageRow,
  type InsightSnapshotRow,
  type PublicationRow,
  type WebhookEventRow,
} from '../db/u5-schema';
import { scope } from '../db/tenancy';
import { InstagramError } from './errors';

type Handle = Db | Tx;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const METRIC_KEYS = [
  'reach',
  'impressions',
  'saves',
  'likes',
  'comments',
  'shares',
  'plays',
  'linkClicks',
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];
export const MAX_PAGE_LIMIT = 50;

export function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

export function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

export function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new InstagramError('INVALID_INPUT', `${field} must be a UUID.`, { field });
  }
  return value;
}

export function sqlErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (current && typeof current === 'object') {
      const code = (current as { code?: unknown }).code;
      if (typeof code === 'string') return code;
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return undefined;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function normalizeLimit(limit: unknown): number {
  const value = typeof limit === 'number' ? limit : 50;
  if (!Number.isFinite(value) || value < 1) return 50;
  return Math.min(MAX_PAGE_LIMIT, Math.floor(value));
}

export function validateMetricMap(raw: unknown): Record<string, number> {
  const record = asRecord(raw);
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!(METRIC_KEYS as readonly string[]).includes(key)) {
      throw new InstagramError('INVALID_INPUT', `Unknown insight metric ${key}.`, { field: 'metrics' });
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new InstagramError('INVALID_INPUT', 'Insight metrics must be non-negative integers.', {
        field: 'metrics',
      });
    }
    result[key] = value;
  }
  return result;
}

/* -------------------------------------------------------------------------- *
 * Publications.
 * -------------------------------------------------------------------------- */

export async function getPublication(
  db: Handle,
  rawProjectId: string,
  publicationId: string,
): Promise<PublicationRow | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(publicationId)) return null;
  const [row] = await db
    .select()
    .from(publications)
    .where(and(eq(publications.projectId, projectId), eq(publications.publicationId, publicationId)))
    .limit(1);
  return row ?? null;
}

export async function listPublications(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; cursor?: string; state?: string } = {},
): Promise<{ items: PublicationRow[]; nextCursor: string | null }> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(publications.projectId, projectId)];
  if (options.state) conditions.push(eq(publications.state, options.state as PublicationRow['state']));
  if (options.cursor) {
    const cursor = decodeCursor(options.cursor);
    if (cursor) {
      conditions.push(
        or(
          lt(publications.updatedAt, cursor.at),
          and(eq(publications.updatedAt, cursor.at), lt(publications.publicationId, cursor.id)),
        )!,
      );
    }
  }
  const rows = await db
    .select()
    .from(publications)
    .where(and(...conditions))
    .orderBy(desc(publications.updatedAt), desc(publications.publicationId))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor:
      rows.length > limit && last
        ? encodeCursor(last.updatedAt, last.publicationId)
        : null,
  };
}

export function encodeCursor(at: Date | string, id: string): string {
  const isoAt = at instanceof Date ? at.toISOString() : new Date(at).toISOString();
  return Buffer.from(JSON.stringify({ at: isoAt, id }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { at: Date; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      at?: string;
      id?: string;
    };
    if (!parsed.at || !parsed.id || !UUID_RE.test(parsed.id)) return null;
    const at = new Date(parsed.at);
    if (Number.isNaN(at.getTime())) return null;
    return { at, id: parsed.id };
  } catch {
    return null;
  }
}

export async function findPublicationByTuple(
  db: Handle,
  rawProjectId: string,
  input: { reviewItemId: string; version: number; contentHash: string },
): Promise<PublicationRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.projectId, projectId),
        eq(publications.reviewItemId, input.reviewItemId),
        eq(publications.version, input.version),
        eq(publications.contentHash, input.contentHash),
      ),
    )
    .orderBy(desc(publications.createdAt))
    .limit(1);
  return row ?? null;
}

export async function findPublicationByPlatformPostId(
  db: Handle,
  rawProjectId: string,
  platformPostId: string,
  exceptPublicationId?: string,
): Promise<PublicationRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const byPost = await db
    .select()
    .from(publications)
    .where(
      and(
        eq(publications.projectId, projectId),
        eq(publications.platformPostId, platformPostId),
      ),
    )
    .limit(2);
  const other = byPost.find((row) => row.publicationId !== exceptPublicationId);
  return other ?? null;
}

/* -------------------------------------------------------------------------- *
 * Insights.
 * -------------------------------------------------------------------------- */

export async function listInsightSnapshots(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; level?: string } = {},
): Promise<InsightSnapshotRow[]> {
  const projectId = scope(rawProjectId).projectId;
  const conditions = [eq(insightSnapshots.projectId, projectId)];
  if (options.level === 'account' || options.level === 'media') {
    conditions.push(eq(insightSnapshots.level, options.level));
  }
  return db
    .select()
    .from(insightSnapshots)
    .where(and(...conditions))
    .orderBy(desc(insightSnapshots.fetchedAt), desc(insightSnapshots.snapshotId))
    .limit(normalizeLimit(options.limit));
}

export function insightDedupeKey(input: {
  projectId: string;
  level: 'account' | 'media';
  source: 'instagram_native_insight' | 'instagram_story_link_click';
  providerObjectId?: string | null;
  windowStart: string;
  windowEnd: string;
}): string {
  const provider = input.providerObjectId && input.providerObjectId.trim() !== ''
    ? input.providerObjectId
    : 'account';
  const preimage = `ig-insight:v1:${input.projectId}:${input.level}:${input.source}:${provider}:${new Date(input.windowStart).toISOString()}:${new Date(input.windowEnd).toISOString()}`;
  return requireSha256(preimage);
}

export function requireSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/* -------------------------------------------------------------------------- *
 * Comments / conversations / DM messages / webhook events.
 * -------------------------------------------------------------------------- */

export async function listComments(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number } = {},
): Promise<CommentRow[]> {
  const projectId = scope(rawProjectId).projectId;
  return db
    .select()
    .from(comments)
    .where(eq(comments.projectId, projectId))
    .orderBy(desc(comments.receivedAt), desc(comments.commentId))
    .limit(normalizeLimit(options.limit));
}

export async function getConversation(
  db: Handle,
  rawProjectId: string,
  conversationId: string,
): Promise<ConversationRow | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(conversationId)) return null;
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.projectId, projectId), eq(conversations.conversationId, conversationId)))
    .limit(1);
  return row ?? null;
}

export async function listConversations(
  db: Handle,
  rawProjectId: string,
): Promise<ConversationRow[]> {
  const projectId = scope(rawProjectId).projectId;
  return db
    .select()
    .from(conversations)
    .where(eq(conversations.projectId, projectId))
    .orderBy(desc(conversations.updatedAt), desc(conversations.conversationId));
}

export async function getDmMessage(
  db: Handle,
  rawProjectId: string,
  messageId: string,
): Promise<DmMessageRow | null> {
  const projectId = scope(rawProjectId).projectId;
  if (!UUID_RE.test(messageId)) return null;
  const [row] = await db
    .select()
    .from(dmMessages)
    .where(and(eq(dmMessages.projectId, projectId), eq(dmMessages.messageId, messageId)))
    .limit(1);
  return row ?? null;
}

export async function listDmMessages(
  db: Handle,
  rawProjectId: string,
  options: { limit?: number; conversationId?: string } = {},
): Promise<DmMessageRow[]> {
  const projectId = scope(rawProjectId).projectId;
  const limit = normalizeLimit(options.limit);
  const conditions = [eq(dmMessages.projectId, projectId)];
  if (options.conversationId) {
    conditions.push(eq(dmMessages.conversationId, options.conversationId));
  }
  return db
    .select()
    .from(dmMessages)
    .where(and(...conditions))
    .orderBy(desc(dmMessages.createdAt), desc(dmMessages.messageId))
    .limit(limit);
}

export async function findDmMessageByTuple(
  db: Handle,
  rawProjectId: string,
  input: { reviewItemId: string; contentHash: string },
): Promise<DmMessageRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(dmMessages)
    .where(
      and(
        eq(dmMessages.projectId, projectId),
        eq(dmMessages.reviewItemId, input.reviewItemId),
        eq(dmMessages.contentHash, input.contentHash),
      ),
    )
    .orderBy(desc(dmMessages.createdAt))
    .limit(1);
  return row ?? null;
}

export async function getWebhookEventByKey(
  db: Handle,
  rawProjectId: string,
  providerEventId: string,
): Promise<WebhookEventRow | null> {
  const projectId = scope(rawProjectId).projectId;
  const [row] = await db
    .select()
    .from(webhookEvents)
    .where(
      and(
        eq(webhookEvents.projectId, projectId),
        eq(webhookEvents.providerEventId, providerEventId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listTouchedStates(
  db: Handle,
  rawProjectId: string,
): Promise<{ publications: number; dmMessages: number }> {
  const projectId = scope(rawProjectId).projectId;
  const [pub] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(publications)
    .where(eq(publications.projectId, projectId));
  const [dm] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(dmMessages)
    .where(eq(dmMessages.projectId, projectId));
  return { publications: pub?.n ?? 0, dmMessages: dm?.n ?? 0 };
}

export function conversationIsOpen(row: ConversationRow, at: Date): boolean {
  return row.state === 'Open' && at.getTime() < row.windowExpiresAt.getTime();
}

export function conversationStateAfterWindow(row: ConversationRow, at: Date): ConversationState {
  if (row.state === 'Closed') return 'Closed';
  return at.getTime() >= row.windowExpiresAt.getTime() ? 'WindowExpired' : 'Open';
}

export type { CommentRow, ConversationRow, DmMessageRow, PublicationRow, InsightSnapshotRow };
export type { ConversationOutcome };
