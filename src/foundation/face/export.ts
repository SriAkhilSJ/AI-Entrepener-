/**
 * The export (u5-face, functional-spec §6; security-design §2).
 *
 * One JSON file, every record this app made, and three properties that are the
 * whole point:
 *
 *   1. **Nothing is stored.** The file is generated in the response and written
 *      nowhere — no object, no temp file, no cache. When the response ends, it
 *      is gone.
 *   2. **Every field is named.** Each table is read through an explicit select,
 *      never a spread of the row, so a column added to the schema later does not
 *      arrive in the owner's file by default.
 *   3. **Every record is in it.** An export that silently omits a table is worse
 *      than no export: the owner trusts it. A review found three tables missing
 *      here (products, publications, runs) because the test compared the file
 *      against this module's own list; the test now holds its own list of table
 *      names, so an omission is a red test rather than a smaller file.
 *
 * The read streams: one query per table, batched, yielded as it is read, so a
 * year of data never sits in memory at once (performance-design §6).
 *
 * Deliberately absent, and named in the file's own note so a reader knows the
 * scope: `account` (the password hash), `session`, `rate_limit`, `account_link`
 * (the Instagram token, even as ciphertext), `delivery` (the download-token
 * hash), `link_token` (a capability) and `run_lease` (a lock, not a record).
 * `workspace_settings` is present without `key_ref`: where a key lives is not a
 * record of anything that happened, and keeping it out keeps the file free of
 * credential-shaped material.
 */

import { asc } from 'drizzle-orm';
import type { Db } from '../../db/client';
import {
  activityEntries,
  attempts,
  clickOuts,
  comments,
  connectionChecks,
  decisions,
  findings,
  heartbeats,
  pendingTriggers,
  planChanges,
  playbookEntries,
  products,
  publications,
  queueItems,
  reachSnapshots,
  refunds,
  runs,
  sales,
  salesFacts,
  schedules,
  shopOrphans,
  shopProducts,
  stopLossStates,
  usageFacts,
  visitFacts,
  weeklyAnalyses,
  workspaceSettings,
} from '../../db/schema';
import { dateKeyInIst } from '../facts/fold';

/** Rows per statement. Big enough to be one query a table, small enough to stream. */
export const EXPORT_BATCH = 250;

export type ExportRow = Record<string, unknown>;

export type ExportChunk = {
  /** The bytes to write, exactly as they must appear in the file. */
  text: string;
  /** Records inside this chunk; 0 for the structural chunks. */
  rows: number;
};

type Page = { limit: number; offset: number };

type TableSpec = {
  /** The key the rows arrive under. */
  key: string;
  read: (db: Db, page: Page) => Promise<ExportRow[]>;
};

/**
 * The allowlist, table by table. `EXPORT_FIELDS` names the same fields so a test
 * can prove each row carries exactly these — a column added later fails that
 * test rather than silently leaving the app.
 */
export const EXPORT_FIELDS = {
  queueItems: [
    'queueItemId',
    'kind',
    'state',
    'scheduledFor',
    'body',
    'hashtags',
    'imageRef',
    'commentRef',
    'claims',
    'listing',
    'link',
    'planChange',
    'lastRejectionReason',
    'editedAt',
    'createdAt',
  ],
  decisions: ['decisionId', 'queueItemId', 'action', 'body', 'scheduledFor', 'reason', 'decidedAt', 'actor'],
  attempts: ['attemptId', 'queueItemId', 'startedAt', 'state'],
  findings: ['findingId', 'subjectRef', 'moment', 'rule', 'plainReason', 'createdAt'],
  activity: ['entryId', 'at', 'actor', 'action', 'runId', 'itemRef', 'reason', 'supersedesEntryId'],
  heartbeats: ['heartbeatId', 'at'],
  schedules: ['scheduleId', 'queueItemId', 'kind', 'at', 'timezone', 'enabled'],
  pendingTriggers: [
    'triggerId',
    'queueItemId',
    'decisionId',
    'contentHash',
    'approvedBody',
    'format',
    'title',
    'price',
    'brief',
    'imageRef',
    'claims',
    'reason',
    'at',
    'attempts',
  ],
  comments: ['commentId', 'eventId', 'platformCommentId', 'postRef', 'author', 'body', 'seenAt'],
  reachSnapshots: [
    'snapshotId',
    'eventId',
    'capturedAt',
    'postRef',
    'views',
    'likes',
    'commentsCount',
    'follows',
    'clicks',
    'saves',
  ],
  visitFacts: ['visitFactId', 'eventId', 'postRef', 'visits', 'at'],
  moneyFacts: ['salesFactId', 'eventId', 'saleIdRef', 'productRef', 'postRef', 'platform', 'amount', 'kind', 'deliveryState', 'at'],
  usageFacts: ['usageFactId', 'eventId', 'at', 'tokensIn', 'tokensOut', 'runId'],
  products: ['productId', 'queueItemId', 'fileRef', 'buyUrl', 'title', 'format', 'price', 'guardrailPassed', 'createdAt'],
  publications: [
    'publicationId',
    'queueItemId',
    'attemptId',
    'accountLinkId',
    'kind',
    'platformPostId',
    'platformCommentId',
    'state',
    'failureReason',
    'attemptedAt',
    'resolvedAt',
    'lastReachReadAt',
    'reachReads',
    'confirmedByOwner',
    'ownerAnswer',
  ],
  connectionChecks: ['connectionCheckId', 'accountLinkId', 'outcome', 'detail', 'checkedAt'],
  runs: [
    'runId',
    'trigger',
    'startedAt',
    'finishedAt',
    'state',
    'angle',
    'angleBasis',
    'tokensUsed',
    'postDrafts',
    'replyDrafts',
    'listingDrafts',
    'refusedDrafts',
    'note',
  ],
  playbookEntries: [
    'playbookEntryId',
    'pattern',
    'kind',
    'evidencePostRefs',
    'evidenceSummary',
    'confidence',
    'uses',
    'wins',
    'firstSeenAt',
    'lastUsedAt',
    'retiredAt',
  ],
  weeklyReadings: [
    'analysisId',
    'weekStart',
    'weekEnd',
    'salesCount',
    'revenuePaise',
    'clicks',
    'visits',
    'reach',
    'engagement',
    'weakestGate',
    'gateNumbers',
    'perPost',
    'sentence',
    'comparedToAnalysisId',
    'createdAt',
  ],
  planChanges: [
    'planChangeId',
    'analysisId',
    'queueItemId',
    'weakestGate',
    'options',
    'chosen',
    'expectedEffect',
    'baselineSalesCount',
    'baselineGateValue',
    'state',
    'appliedAt',
    'outcomeMeasuredAt',
    'outcome',
  ],
  stopLossStates: [
    'stopLossStateId',
    'consecutiveZeroSaleWeeks',
    'firedAt',
    'reason',
    'lastCountedWeekStart',
    'updatedAt',
  ],
  shopProducts: [
    'productId',
    'listingQueueItemId',
    'format',
    'title',
    'fileRef',
    'fileBytes',
    'pricePaise',
    'priceSource',
    'state',
    'refusalReason',
    'manufacturedAt',
    'createdAt',
  ],
  sales: [
    'saleId',
    'provider',
    'providerPaymentId',
    'providerOrderId',
    'productId',
    'amountPaise',
    'currency',
    'buyerRef',
    'postRef',
    'state',
    'paidAt',
    'deliveredAt',
  ],
  refunds: ['refundId', 'saleId', 'providerRefundId', 'amountPaise', 'reason', 'refundedAt'],
  clickOuts: ['clickOutId', 'linkToken', 'postRef', 'platform', 'targetUrl', 'clickedAt'],
  shopOrphans: ['orphanId', 'kind', 'eventRef', 'providerRef', 'paymentRef', 'amountPaise', 'sentence', 'appliedAt', 'at'],
  workspaceSettings: [
    'workspaceId',
    'niche',
    'nicheChangedAt',
    'modelBaseUrl',
    'modelName',
    'paymentProvider',
    'paused',
    'pausedBy',
    'pausedReason',
    'dailyTokenCap',
    'createdAt',
  ],
} as const;

const TABLES: readonly TableSpec[] = [
  {
    key: 'queueItems',
    read: async (db, page) =>
      db
        .select({
          queueItemId: queueItems.queueItemId,
          kind: queueItems.kind,
          state: queueItems.state,
          scheduledFor: queueItems.scheduledFor,
          body: queueItems.body,
          hashtags: queueItems.hashtags,
          imageRef: queueItems.imageRef,
          commentRef: queueItems.commentRef,
          claims: queueItems.claims,
          listing: queueItems.listing,
          link: queueItems.link,
          planChange: queueItems.planChange,
          lastRejectionReason: queueItems.lastRejectionReason,
          editedAt: queueItems.editedAt,
          createdAt: queueItems.createdAt,
        })
        .from(queueItems)
        .orderBy(asc(queueItems.createdAt), asc(queueItems.queueItemId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'decisions',
    read: async (db, page) =>
      db
        .select({
          decisionId: decisions.decisionId,
          queueItemId: decisions.queueItemId,
          action: decisions.action,
          body: decisions.body,
          scheduledFor: decisions.scheduledFor,
          reason: decisions.reason,
          decidedAt: decisions.decidedAt,
          actor: decisions.actor,
        })
        .from(decisions)
        .orderBy(asc(decisions.decidedAt), asc(decisions.decisionId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'attempts',
    read: async (db, page) =>
      db
        .select({
          attemptId: attempts.attemptId,
          queueItemId: attempts.queueItemId,
          startedAt: attempts.startedAt,
          state: attempts.state,
        })
        .from(attempts)
        .orderBy(asc(attempts.startedAt), asc(attempts.attemptId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'findings',
    read: async (db, page) =>
      db
        .select({
          findingId: findings.findingId,
          subjectRef: findings.subjectRef,
          moment: findings.moment,
          rule: findings.rule,
          plainReason: findings.plainReason,
          createdAt: findings.createdAt,
        })
        .from(findings)
        .orderBy(asc(findings.createdAt), asc(findings.findingId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'activity',
    read: async (db, page) =>
      db
        .select({
          entryId: activityEntries.entryId,
          at: activityEntries.at,
          actor: activityEntries.actor,
          action: activityEntries.action,
          runId: activityEntries.runId,
          itemRef: activityEntries.itemRef,
          reason: activityEntries.reason,
          supersedesEntryId: activityEntries.supersedesEntryId,
        })
        .from(activityEntries)
        .orderBy(asc(activityEntries.at), asc(activityEntries.entryId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'heartbeats',
    read: async (db, page) =>
      db
        .select({ heartbeatId: heartbeats.heartbeatId, at: heartbeats.at })
        .from(heartbeats)
        .orderBy(asc(heartbeats.at), asc(heartbeats.heartbeatId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'schedules',
    read: async (db, page) =>
      db
        .select({
          scheduleId: schedules.scheduleId,
          queueItemId: schedules.queueItemId,
          kind: schedules.kind,
          at: schedules.at,
          timezone: schedules.timezone,
          enabled: schedules.enabled,
        })
        .from(schedules)
        .orderBy(asc(schedules.at), asc(schedules.scheduleId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'pendingTriggers',
    read: async (db, page) =>
      db
        .select({
          triggerId: pendingTriggers.triggerId,
          queueItemId: pendingTriggers.queueItemId,
          decisionId: pendingTriggers.decisionId,
          contentHash: pendingTriggers.contentHash,
          approvedBody: pendingTriggers.approvedBody,
          format: pendingTriggers.format,
          title: pendingTriggers.title,
          price: pendingTriggers.price,
          brief: pendingTriggers.brief,
          imageRef: pendingTriggers.imageRef,
          claims: pendingTriggers.claims,
          reason: pendingTriggers.reason,
          at: pendingTriggers.at,
          attempts: pendingTriggers.attempts,
        })
        .from(pendingTriggers)
        .orderBy(asc(pendingTriggers.at), asc(pendingTriggers.triggerId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'comments',
    read: async (db, page) =>
      db
        .select({
          commentId: comments.commentId,
          eventId: comments.eventId,
          platformCommentId: comments.platformCommentId,
          postRef: comments.postRef,
          author: comments.author,
          body: comments.body,
          seenAt: comments.seenAt,
        })
        .from(comments)
        .orderBy(asc(comments.seenAt), asc(comments.commentId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'reachSnapshots',
    read: async (db, page) =>
      db
        .select({
          snapshotId: reachSnapshots.snapshotId,
          eventId: reachSnapshots.eventId,
          capturedAt: reachSnapshots.capturedAt,
          postRef: reachSnapshots.postRef,
          views: reachSnapshots.views,
          likes: reachSnapshots.likes,
          commentsCount: reachSnapshots.commentsCount,
          follows: reachSnapshots.follows,
          clicks: reachSnapshots.clicks,
          saves: reachSnapshots.saves,
        })
        .from(reachSnapshots)
        .orderBy(asc(reachSnapshots.capturedAt), asc(reachSnapshots.snapshotId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'visitFacts',
    read: async (db, page) =>
      db
        .select({
          visitFactId: visitFacts.visitFactId,
          eventId: visitFacts.eventId,
          postRef: visitFacts.postRef,
          visits: visitFacts.visits,
          at: visitFacts.at,
        })
        .from(visitFacts)
        .orderBy(asc(visitFacts.at), asc(visitFacts.visitFactId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'moneyFacts',
    read: async (db, page) =>
      db
        .select({
          salesFactId: salesFacts.salesFactId,
          eventId: salesFacts.eventId,
          saleIdRef: salesFacts.saleIdRef,
          productRef: salesFacts.productRef,
          postRef: salesFacts.postRef,
          platform: salesFacts.platform,
          amount: salesFacts.amount,
          kind: salesFacts.kind,
          deliveryState: salesFacts.deliveryState,
          at: salesFacts.at,
        })
        .from(salesFacts)
        .orderBy(asc(salesFacts.at), asc(salesFacts.salesFactId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'usageFacts',
    read: async (db, page) =>
      db
        .select({
          usageFactId: usageFacts.usageFactId,
          eventId: usageFacts.eventId,
          at: usageFacts.at,
          tokensIn: usageFacts.tokensIn,
          tokensOut: usageFacts.tokensOut,
          runId: usageFacts.runId,
        })
        .from(usageFacts)
        .orderBy(asc(usageFacts.at), asc(usageFacts.usageFactId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'products',
    read: async (db, page) =>
      db
        .select({
          productId: products.productId,
          queueItemId: products.queueItemId,
          fileRef: products.fileRef,
          buyUrl: products.buyUrl,
          title: products.title,
          format: products.format,
          price: products.price,
          guardrailPassed: products.guardrailPassed,
          createdAt: products.createdAt,
        })
        .from(products)
        .orderBy(asc(products.createdAt), asc(products.productId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'publications',
    read: async (db, page) =>
      db
        .select({
          publicationId: publications.publicationId,
          queueItemId: publications.queueItemId,
          attemptId: publications.attemptId,
          accountLinkId: publications.accountLinkId,
          kind: publications.kind,
          platformPostId: publications.platformPostId,
          platformCommentId: publications.platformCommentId,
          state: publications.state,
          failureReason: publications.failureReason,
          attemptedAt: publications.attemptedAt,
          resolvedAt: publications.resolvedAt,
          lastReachReadAt: publications.lastReachReadAt,
          reachReads: publications.reachReads,
          confirmedByOwner: publications.confirmedByOwner,
          ownerAnswer: publications.ownerAnswer,
        })
        .from(publications)
        .orderBy(asc(publications.attemptedAt), asc(publications.publicationId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'connectionChecks',
    read: async (db, page) =>
      db
        .select({
          connectionCheckId: connectionChecks.connectionCheckId,
          accountLinkId: connectionChecks.accountLinkId,
          outcome: connectionChecks.outcome,
          detail: connectionChecks.detail,
          checkedAt: connectionChecks.checkedAt,
        })
        .from(connectionChecks)
        .orderBy(asc(connectionChecks.checkedAt), asc(connectionChecks.connectionCheckId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'runs',
    read: async (db, page) =>
      db
        .select({
          runId: runs.runId,
          trigger: runs.trigger,
          startedAt: runs.startedAt,
          finishedAt: runs.finishedAt,
          state: runs.state,
          angle: runs.angle,
          angleBasis: runs.angleBasis,
          tokensUsed: runs.tokensUsed,
          postDrafts: runs.postDrafts,
          replyDrafts: runs.replyDrafts,
          listingDrafts: runs.listingDrafts,
          refusedDrafts: runs.refusedDrafts,
          note: runs.note,
        })
        .from(runs)
        .orderBy(asc(runs.startedAt), asc(runs.runId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'playbookEntries',
    read: async (db, page) =>
      db
        .select({
          playbookEntryId: playbookEntries.playbookEntryId,
          pattern: playbookEntries.pattern,
          kind: playbookEntries.kind,
          evidencePostRefs: playbookEntries.evidencePostRefs,
          evidenceSummary: playbookEntries.evidenceSummary,
          confidence: playbookEntries.confidence,
          uses: playbookEntries.uses,
          wins: playbookEntries.wins,
          firstSeenAt: playbookEntries.firstSeenAt,
          lastUsedAt: playbookEntries.lastUsedAt,
          retiredAt: playbookEntries.retiredAt,
        })
        .from(playbookEntries)
        .orderBy(asc(playbookEntries.firstSeenAt), asc(playbookEntries.playbookEntryId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'weeklyReadings',
    read: async (db, page) =>
      db
        .select({
          analysisId: weeklyAnalyses.analysisId,
          weekStart: weeklyAnalyses.weekStart,
          weekEnd: weeklyAnalyses.weekEnd,
          salesCount: weeklyAnalyses.salesCount,
          revenuePaise: weeklyAnalyses.revenuePaise,
          clicks: weeklyAnalyses.clicks,
          visits: weeklyAnalyses.visits,
          reach: weeklyAnalyses.reach,
          engagement: weeklyAnalyses.engagement,
          weakestGate: weeklyAnalyses.weakestGate,
          gateNumbers: weeklyAnalyses.gateNumbers,
          perPost: weeklyAnalyses.perPost,
          sentence: weeklyAnalyses.sentence,
          comparedToAnalysisId: weeklyAnalyses.comparedToAnalysisId,
          createdAt: weeklyAnalyses.createdAt,
        })
        .from(weeklyAnalyses)
        .orderBy(asc(weeklyAnalyses.createdAt), asc(weeklyAnalyses.analysisId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'planChanges',
    read: async (db, page) =>
      db
        .select({
          planChangeId: planChanges.planChangeId,
          analysisId: planChanges.analysisId,
          queueItemId: planChanges.queueItemId,
          weakestGate: planChanges.weakestGate,
          options: planChanges.options,
          chosen: planChanges.chosen,
          expectedEffect: planChanges.expectedEffect,
          baselineSalesCount: planChanges.baselineSalesCount,
          baselineGateValue: planChanges.baselineGateValue,
          state: planChanges.state,
          appliedAt: planChanges.appliedAt,
          outcomeMeasuredAt: planChanges.outcomeMeasuredAt,
          outcome: planChanges.outcome,
        })
        .from(planChanges)
        .orderBy(asc(planChanges.planChangeId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'stopLossStates',
    read: async (db, page) =>
      db
        .select({
          stopLossStateId: stopLossStates.stopLossStateId,
          consecutiveZeroSaleWeeks: stopLossStates.consecutiveZeroSaleWeeks,
          firedAt: stopLossStates.firedAt,
          reason: stopLossStates.reason,
          lastCountedWeekStart: stopLossStates.lastCountedWeekStart,
          updatedAt: stopLossStates.updatedAt,
        })
        .from(stopLossStates)
        .orderBy(asc(stopLossStates.stopLossStateId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'shopProducts',
    read: async (db, page) =>
      db
        .select({
          productId: shopProducts.productId,
          listingQueueItemId: shopProducts.listingQueueItemId,
          format: shopProducts.format,
          title: shopProducts.title,
          fileRef: shopProducts.fileRef,
          fileBytes: shopProducts.fileBytes,
          pricePaise: shopProducts.pricePaise,
          priceSource: shopProducts.priceSource,
          state: shopProducts.state,
          refusalReason: shopProducts.refusalReason,
          manufacturedAt: shopProducts.manufacturedAt,
          createdAt: shopProducts.createdAt,
        })
        .from(shopProducts)
        .orderBy(asc(shopProducts.createdAt), asc(shopProducts.productId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'sales',
    read: async (db, page) =>
      db
        .select({
          saleId: sales.saleId,
          provider: sales.provider,
          providerPaymentId: sales.providerPaymentId,
          providerOrderId: sales.providerOrderId,
          productId: sales.productId,
          amountPaise: sales.amountPaise,
          currency: sales.currency,
          buyerRef: sales.buyerRef,
          postRef: sales.postRef,
          state: sales.state,
          paidAt: sales.paidAt,
          deliveredAt: sales.deliveredAt,
        })
        .from(sales)
        .orderBy(asc(sales.paidAt), asc(sales.saleId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'refunds',
    read: async (db, page) =>
      db
        .select({
          refundId: refunds.refundId,
          saleId: refunds.saleId,
          providerRefundId: refunds.providerRefundId,
          amountPaise: refunds.amountPaise,
          reason: refunds.reason,
          refundedAt: refunds.refundedAt,
        })
        .from(refunds)
        .orderBy(asc(refunds.refundedAt), asc(refunds.refundId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'clickOuts',
    read: async (db, page) =>
      db
        .select({
          clickOutId: clickOuts.clickOutId,
          linkToken: clickOuts.linkToken,
          postRef: clickOuts.postRef,
          platform: clickOuts.platform,
          targetUrl: clickOuts.targetUrl,
          clickedAt: clickOuts.clickedAt,
        })
        .from(clickOuts)
        .orderBy(asc(clickOuts.clickedAt), asc(clickOuts.clickOutId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'shopOrphans',
    read: async (db, page) =>
      db
        .select({
          orphanId: shopOrphans.orphanId,
          kind: shopOrphans.kind,
          eventRef: shopOrphans.eventRef,
          providerRef: shopOrphans.providerRef,
          paymentRef: shopOrphans.paymentRef,
          amountPaise: shopOrphans.amountPaise,
          sentence: shopOrphans.sentence,
          appliedAt: shopOrphans.appliedAt,
          at: shopOrphans.at,
        })
        .from(shopOrphans)
        .orderBy(asc(shopOrphans.at), asc(shopOrphans.orphanId))
        .limit(page.limit)
        .offset(page.offset),
  },
  {
    key: 'workspaceSettings',
    read: async (db, page) =>
      db
        .select({
          workspaceId: workspaceSettings.workspaceId,
          niche: workspaceSettings.niche,
          nicheChangedAt: workspaceSettings.nicheChangedAt,
          modelBaseUrl: workspaceSettings.modelBaseUrl,
          modelName: workspaceSettings.modelName,
          paymentProvider: workspaceSettings.paymentProvider,
          paused: workspaceSettings.paused,
          pausedBy: workspaceSettings.pausedBy,
          pausedReason: workspaceSettings.pausedReason,
          dailyTokenCap: workspaceSettings.dailyTokenCap,
          createdAt: workspaceSettings.createdAt,
        })
        .from(workspaceSettings)
        .orderBy(asc(workspaceSettings.workspaceId))
        .limit(page.limit)
        .offset(page.offset),
  },
];

/** The tables in the file, in the order they arrive. */
export const EXPORT_TABLES = TABLES.map((table) => table.key);

/**
 * What is **not** in the file, and why: each one is a credential, a session or a
 * lock rather than a record of anything the business did.
 */
export const EXPORT_EXCLUDED = [
  'account',
  'session',
  'rate_limit',
  'account_link',
  'delivery',
  'link_token',
  'run_lease',
] as const;

/** What is in the file, and what is not — the note the response carries. */
export const EXPORT_NOTE =
  'Every record this app made, table by table: the queue items and their decisions, attempts, findings, activity and heartbeats, schedules and pending triggers, comments, reach snapshots, visits, money facts, usage, products and publications, connection checks, runs, the playbook, weekly readings and their plan changes, the stop-loss, the shop’s products, sales, refunds, click-outs and unplaced messages, and the workspace’s own settings (without the key reference). Nothing is filtered by date, summarised or rounded. No password hash, no Instagram token — not even encrypted — no session, no login counter, no download capability and no run lock is in this file.';

/** `ai-founder-export-<YYYY-MM-DD>.json`, the day being the owner's IST day. */
export function exportFilename(now: Date): string {
  return `ai-founder-export-${dateKeyInIst(now, 'day')}.json`;
}

/**
 * The file, as chunks. Structural text carries `rows: 0`; a batch of rows carries
 * its own count, so the route can log what it sent without reading it again.
 */
export async function* exportChunks(
  db: Db,
  options: { now: Date; batch?: number },
): AsyncGenerator<ExportChunk, void, void> {
  const batch = options.batch ?? EXPORT_BATCH;

  yield {
    text:
      '{"app":"ai-founder","exportVersion":2' +
      `,"generatedAt":${JSON.stringify(options.now.toISOString())}` +
      ',"timezone":"Asia/Kolkata"' +
      `,"note":${JSON.stringify(EXPORT_NOTE)}` +
      `,"excluded":${JSON.stringify(EXPORT_EXCLUDED)}` +
      ',"tables":{',
    rows: 0,
  };

  for (const [index, table] of TABLES.entries()) {
    if (index > 0) yield { text: ',', rows: 0 };
    yield { text: `${JSON.stringify(table.key)}:[`, rows: 0 };

    let offset = 0;
    let firstRow = true;
    for (;;) {
      const rows = await table.read(db, { limit: batch, offset });
      if (rows.length === 0) break;

      yield {
        text: rows
          .map((row, position) => `${firstRow && position === 0 ? '' : ','}${JSON.stringify(row)}`)
          .join(''),
        rows: rows.length,
      };

      firstRow = false;
      if (rows.length < batch) break;
      offset += batch;
    }

    yield { text: ']', rows: 0 };
  }

  yield { text: '}}', rows: 0 };
}
