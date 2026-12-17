import type { Db } from '../db/client';
import type { OwnerSession } from '../auth/owner-session';
import { listApprovalQueue } from '../content/reviewDesk';
import { readConnectionDisplay } from '../instagram/connection';
import { readPatternForDecision } from '../learning/readModels';
import { dataOr, safeSection } from './sections';
import { truncatePreview } from './format';
import type { ApprovalCardView, ApprovalsView } from './types';

export type ApprovalsDeps = {
  listQueue: (options: { cursor?: string; limit: number }) => Promise<{
    items: Array<{
      itemId: string;
      projectId: string;
      projectName: string;
      kind: string;
      subjectId: string;
      version: number;
      contentHash: string;
      state: string;
      held: boolean;
      preview: Record<string, unknown>;
      ageMs: number;
      createdAt: string;
      updatedAt: string;
    }>;
    nextCursor: string | null;
  }>;
  readConnection: (projectId: string) => Promise<Awaited<ReturnType<typeof readConnectionDisplay>>>;
  readPattern: (decisionId: string) => Promise<Awaited<ReturnType<typeof readPatternForDecision>>>;
  projectName: (projectId: string) => Promise<string | null>;
};

function safePreview(kind: string, preview: Record<string, unknown>): Record<string, unknown> {
  const pick = (keys: string[]) => {
    const out: Record<string, unknown> = {};
    for (const key of keys) if (preview[key] !== undefined) out[key] = preview[key];
    return out;
  };
  if (kind === 'content') {
    const out = pick(['format', 'caption', 'disclosure', 'isAffiliate', 'linkUrl', 'media', 'firstComment', 'reelPlan']);
    if (typeof out['caption'] === 'string') out['captionPreview'] = truncatePreview(out['caption'] as string, 240);
    return out;
  }
  if (kind === 'listing') {
    return pick(['title', 'caption', 'priceMinor', 'price', 'currency', 'whatBuyerReceives', 'linkUrl', 'disclosure']);
  }
  if (kind === 'dm_reply') return pick(['to', 'text']);
  if (kind === 'plan_change' || kind === 'niche_change') {
    return pick(['proposed', 'proposal', 'current', 'scope', 'evidence']);
  }
  if (kind === 'refund') return pick(['saleId', 'amountMinor']);
  if (kind === 'quality_override') return pick(['provider', 'reason', 'amountMinor']);
  return {};
}

export function defaultApprovalsDeps(db: Db, owner: OwnerSession, now: () => Date): ApprovalsDeps {
  return {
    listQueue: (options) =>
      listApprovalQueue(db, owner.ownerId, {
        ...(options.cursor ? { cursor: options.cursor } : {}),
        limit: options.limit,
        now,
      }),
    readConnection: (projectId) => readConnectionDisplay(db, projectId),
    readPattern: (decisionId) => readPatternForDecision(db, owner.ownerId, decisionId),
    projectName: async () => null,
  };
}

export async function readApprovalsView(
  db: Db,
  owner: OwnerSession,
  options: { itemId?: string; cursor?: string; limit?: number; now?: () => Date; deps?: Partial<ApprovalsDeps> } = {},
): Promise<ApprovalsView> {
  const now = options.now ?? (() => new Date());
  const deps: ApprovalsDeps = { ...defaultApprovalsDeps(db, owner, now), ...options.deps };
  const limit = Math.min(50, Math.max(1, Math.trunc(options.limit ?? 50)));

  const queueSection = await safeSection('queue', () =>
    deps.listQueue({ ...(options.cursor ? { cursor: options.cursor } : {}), limit }),
  );
  const page = dataOr(queueSection, { items: [], nextCursor: null });
  const projectIds = Array.from(new Set(page.items.map((i) => i.projectId)));

  const [connectionsSection, patternsSection] = await Promise.all([
    safeSection('connections', async () => {
      const entries = await Promise.all(
        projectIds.map(async (id) => [id, await deps.readConnection(id)] as const),
      );
      return Object.fromEntries(entries) as Record<string, Awaited<ReturnType<typeof readConnectionDisplay>>>;
    }),
    safeSection('patterns', async () => {
      const out: Record<string, Awaited<ReturnType<typeof readPatternForDecision>>> = {};
      await Promise.all(
        page.items.map(async (item) => {
          if (item.kind !== 'plan_change' && item.kind !== 'niche_change') return;
          const evidence = item.preview['evidence'];
          const decisionId =
            evidence && typeof evidence === 'object' && !Array.isArray(evidence)
              ? (evidence as Record<string, unknown>)['decisionId']
              : undefined;
          if (typeof decisionId === 'string' && decisionId.trim() !== '') {
            out[item.itemId] = await deps.readPattern(decisionId.trim());
          }
        }),
      );
      return out;
    }),
  ]);

  const connections = dataOr(connectionsSection, {} as Record<string, Awaited<ReturnType<typeof readConnectionDisplay>>>);
  const patterns = dataOr(patternsSection, {} as Record<string, Awaited<ReturnType<typeof readPatternForDecision>>>);

  const items: ApprovalCardView[] = page.items.map((item) => {
    const connection = connections[item.projectId];
    return {
      itemId: item.itemId,
      projectId: item.projectId,
      projectName: item.projectName,
      kind: item.kind,
      subjectId: item.subjectId,
      version: item.version,
      contentHash: item.contentHash,
      state: item.state,
      held: item.held,
      preview: safePreview(item.kind, item.preview),
      ageMs: item.ageMs,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      connectionState: connection?.state ?? null,
      pattern: patterns[item.itemId] ?? null,
    };
  });

  const heldProjects = Array.from(new Set(items.filter((i) => i.held).map((i) => i.projectName)));
  const disconnectedProjects = Array.from(
    new Set(
      items
        .filter((i) => i.connectionState !== null && i.connectionState !== 'connected')
        .map((i) => i.projectName),
    ),
  );

  return {
    items,
    nextCursor: page.nextCursor,
    banners: { heldProjects, disconnectedProjects },
    empty: items.length === 0 && queueSection.ok,
    emptyMessage: 'Nothing waiting — the next run is at 04:00 IST',
    sections: { queue: queueSection, connections: connectionsSection, patterns: patternsSection },
  };
}
