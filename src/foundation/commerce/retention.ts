/**
 * W7 — Bounded retention sweep (NFR32.8, BR6.9).
 * U6-owned dataTypes only: buyer_contact anonymizes Buyer contact fields;
 * click_meta clears utm/referrer_class keeping the click row; sale/refund/
 * delivery financial rows are never hard-deleted. dm_conversation/comment_author
 * policies are exported via getRetentionPolicy for U5; U6 never writes
 * instagram_*. Batches <= 500 rows per dataType, <= 10 projects per tick, stops
 * starting new work at 40 s, at most once per 24 h per project. Idempotent.
 */

import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { transaction } from '../db/client';
import {
  commerceBuyers,
  commerceClickOuts,
  commerceDeliveries,
  commerceRetentionPolicies,
  type RetentionPolicyRow,
} from '../db/u6-schema';
import { logger as sharedLogger, type Logger } from '../../shared/logger';
import { appendCommerceAudit } from './repo';

export const RETENTION_MAX_PROJECTS = 10;
export const RETENTION_MAX_ROWS_PER_TYPE = 500;
export const RETENTION_STOP_START_MS = 40_000;
export const RETENTION_MIN_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const RETENTION_ANONYMIZED_PLACEHOLDER = 'anonymized';

export type RetentionSweepOptions = {
  now?: Date | (() => Date);
  deadlineAt?: Date;
  budgetMs?: number;
  wallNow?: () => number;
  maxProjects?: number;
  maxRowsPerType?: number;
  logger?: Logger;
  sliceMs?: number;
};

export type RetentionPolicySweepResult = {
  projectId: string;
  policyId: string;
  dataType: RetentionPolicyRow['dataType'];
  action: RetentionPolicyRow['action'];
  rowsAffected: number;
};

export type RetentionSweepResult = {
  projectsProcessed: number;
  policiesProcessed: number;
  rowsAffected: number;
  results: RetentionPolicySweepResult[];
};

export async function runRetentionSweep(
  db: Db,
  options: RetentionSweepOptions = {},
): Promise<RetentionSweepResult> {
  const nowFn =
    typeof options.now === 'function'
      ? options.now
      : () => (options.now instanceof Date ? options.now : new Date());
  const logger = options.logger ?? sharedLogger;
  const wallNow = options.wallNow ?? (() => Date.now());
  const at = nowFn();
  const started = wallNow();
  const budgetMs =
    options.budgetMs ??
    options.sliceMs ??
    (options.deadlineAt
      ? Math.max(1, options.deadlineAt.getTime() - wallNow())
      : 45_000);
  const stopStartAt = Math.min(RETENTION_STOP_START_MS, Math.max(1, budgetMs - 1000));
  const maxProjects = Math.max(1, options.maxProjects ?? RETENTION_MAX_PROJECTS);
  const maxRows = Math.max(1, options.maxRowsPerType ?? RETENTION_MAX_ROWS_PER_TYPE);
  const minIntervalCutoff = new Date(at.getTime() - RETENTION_MIN_INTERVAL_MS);

  const policies = await db
    .select()
    .from(commerceRetentionPolicies)
    .where(
      and(
        eq(commerceRetentionPolicies.active, true),
        lte(commerceRetentionPolicies.updatedAt, minIntervalCutoff),
      ),
    )
    .orderBy(sql`${commerceRetentionPolicies.updatedAt} ASC`, sql`${commerceRetentionPolicies.policyId} ASC`);

  const byProject = new Map<string, RetentionPolicyRow[]>();
  for (const policy of policies) {
    const list = byProject.get(policy.projectId) ?? [];
    list.push(policy);
    byProject.set(policy.projectId, list);
  }

  const results: RetentionPolicySweepResult[] = [];
  let projectsProcessed = 0;
  let policiesProcessed = 0;

  for (const [projectId, projectPolicies] of byProject.entries()) {
    if (projectsProcessed >= maxProjects) break;
    if (wallNow() - started >= stopStartAt) break;
    projectsProcessed += 1;
    for (const policy of projectPolicies) {
      if (wallNow() - started >= stopStartAt) break;
      const cutoff = new Date(at.getTime() - policy.retentionDays * 24 * 60 * 60 * 1000);
      let rowsAffected = 0;
      if (policy.dataType === 'buyer_contact') {
        const due = await db
          .select({ buyerId: commerceBuyers.buyerId })
          .from(commerceBuyers)
          .where(
            and(
              eq(commerceBuyers.projectId, projectId),
              lte(commerceBuyers.createdAt, cutoff),
              isNull(commerceBuyers.anonymizedAt),
            ),
          )
          .limit(maxRows);
        const ids = due.map((row) => row.buyerId);
        if (ids.length > 0) {
          const updated = await db
            .update(commerceBuyers)
            .set({
              buyerRef: `${RETENTION_ANONYMIZED_PLACEHOLDER}:${projectId.slice(0, 8)}`,
              emailMasked: null,
              nameMasked: null,
              anonymizedAt: at,
            })
            .where(
              and(
                eq(commerceBuyers.projectId, projectId),
                inArray(commerceBuyers.buyerId, ids),
                isNull(commerceBuyers.anonymizedAt),
              ),
            )
            .returning({ buyerId: commerceBuyers.buyerId });
          rowsAffected = updated.length;
        }
      } else if (policy.dataType === 'click_meta') {
        const due = await db
          .select({ clickId: commerceClickOuts.clickId })
          .from(commerceClickOuts)
          .where(
            and(
              eq(commerceClickOuts.projectId, projectId),
              lte(commerceClickOuts.occurredAt, cutoff),
              or(isNotNull(commerceClickOuts.utm), isNotNull(commerceClickOuts.referrerClass)),
            ),
          )
          .limit(maxRows);
        const ids = due.map((row) => row.clickId);
        if (ids.length > 0) {
          const updated = await db
            .update(commerceClickOuts)
            .set({ utm: null, referrerClass: null })
            .where(
              and(
                eq(commerceClickOuts.projectId, projectId),
                inArray(commerceClickOuts.clickId, ids),
              ),
            )
            .returning({ clickId: commerceClickOuts.clickId });
          rowsAffected = updated.length;
        }
      } else if (policy.dataType === 'delivery_record') {
        if (policy.action === 'delete' || policy.action === 'anonymize') {
          const due = await db
            .select({ deliveryId: commerceDeliveries.deliveryId })
            .from(commerceDeliveries)
            .where(
              and(
                eq(commerceDeliveries.projectId, projectId),
                lte(commerceDeliveries.issuedAt, cutoff),
                isNotNull(commerceDeliveries.lastDownloadAt),
              ),
            )
            .limit(maxRows);
          const ids = due.map((row) => row.deliveryId);
          if (ids.length > 0) {
            const updated = await db
              .update(commerceDeliveries)
              .set({ lastDownloadAt: null })
              .where(
                and(
                  eq(commerceDeliveries.projectId, projectId),
                  inArray(commerceDeliveries.deliveryId, ids),
                ),
              )
              .returning({ deliveryId: commerceDeliveries.deliveryId });
            rowsAffected = updated.length;
          }
        }
      }
      // sale_record / refund_record: financial minimum retained, never deleted.
      // dm_conversation / comment_author: owned by U5, exported via policy only.
      policiesProcessed += 1;
      results.push({
        projectId,
        policyId: policy.policyId,
        dataType: policy.dataType,
        action: policy.action,
        rowsAffected,
      });
      await appendCommerceAudit(db, {
        projectId,
        actor: 'worker',
        action: 'retention.swept',
        reasonCode: null,
        subjectKind: 'retention_policy',
        subjectId: policy.policyId,
        details: {
          policyId: policy.policyId,
          dataType: policy.dataType,
          action: policy.action,
          rowsAffected,
        },
        occurredAt: at,
      });
      logger.info('privacy.retention', {
        projectId,
        policyId: policy.policyId,
        dataType: policy.dataType,
        action: policy.action,
        rowsAffected,
      });
    }
    // Record the sweep time on the project's policies (at most once per 24 h).
    await transaction(async (tx) => {
      await tx
        .update(commerceRetentionPolicies)
        .set({ updatedAt: at })
        .where(
          and(
            eq(commerceRetentionPolicies.projectId, projectId),
            eq(commerceRetentionPolicies.active, true),
          ),
        );
    }, db);
  }

  return {
    projectsProcessed,
    policiesProcessed,
    rowsAffected: results.reduce((sum, entry) => sum + entry.rowsAffected, 0),
    results,
  };
}
