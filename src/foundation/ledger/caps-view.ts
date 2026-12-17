/**
 * U2 additive read-only caps view for U8 Console: current caps plus the
 * read-only pending one-operation (over-cap) authorizations with real
 * Active | Consumed | Expired states derived from expires_at/consumed_at.
 */

import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { overCapAuthorizations } from '../db/u2-schema';
import { readCaps, type CapView } from './ledger';
import { requireOwnedProject } from '../project/repo';

export type PendingOverCapState = 'Active' | 'Consumed' | 'Expired';

export type PendingOverCap = {
  authorizationId: string;
  owner: 'Owner';
  amountMinor: number;
  reason: string;
  operationRef: string;
  capKind: string;
  issuedAt: string;
  expiresAt: string | null;
  state: PendingOverCapState;
};

export type CapsView = {
  caps: CapView;
  pendingOverCap: PendingOverCap[];
  asOf: string;
};

export async function readCapsView(
  db: Db,
  ownerId: string,
  rawProjectId: string,
  options: { now?: () => Date; limit?: number } = {},
): Promise<CapsView> {
  const projectId = await requireOwnedProject(db, ownerId, rawProjectId);
  const now = options.now ?? (() => new Date());
  const at = now();
  const limit = Math.min(50, Math.max(1, Math.trunc(options.limit ?? 50)));
  const caps = await readCaps(db, projectId, { now });
  const rows = await db
    .select()
    .from(overCapAuthorizations)
    .where(eq(overCapAuthorizations.projectId, projectId))
    .orderBy(desc(overCapAuthorizations.issuedAt), desc(overCapAuthorizations.authorizationId))
    .limit(limit);

  const pendingOverCap: PendingOverCap[] = rows.map((row) => {
    const state: PendingOverCapState =
      row.consumedAt !== null
        ? 'Consumed'
        : row.expiresAt !== null && row.expiresAt.getTime() <= at.getTime()
          ? 'Expired'
          : 'Active';
    return {
      authorizationId: row.authorizationId,
      owner: 'Owner',
      amountMinor: row.amountMinor,
      reason: row.operationRef,
      operationRef: row.operationRef,
      capKind: row.capKind,
      issuedAt: row.issuedAt.toISOString(),
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      state,
    };
  });

  return { caps, pendingOverCap, asOf: caps.asOf };
}
