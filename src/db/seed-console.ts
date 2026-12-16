/**
 * Test-only console fixture (SEED_CONSOLE_FIXTURE=1, never production): builds
 * four console projects and deterministic fake data for every console screen.
 * No real secrets, customer PII or live provider calls.
 */

import { randomUUID, createHash } from 'node:crypto';
import type { Db } from './client';
import { seedU1 } from './seed-u1';
import { projectRepo } from '../foundation/project/repo';
import { connect } from '../foundation/connection/store';
import {
  providerConfigs,
  qualityEvaluations,
  mediaObjects,
  jobs,
} from '../foundation/db/u2-schema';
import {
  researchReports,
  strategies,
  creativeBriefs,
  decisionRecords,
} from '../foundation/db/u3-schema';
import { contentItems, contentPlans, renderJobs, reviewItems, contentEvaluations } from '../foundation/db/u4-schema';
import {
  createBuyer,
  createCheckoutRow,
  createContentDealRow,
  createDataRequest,
  createDelivery,
  createListingRow,
  createOffer,
  createRefundRow,
  createSaleRow,
  insertCommissionImport,
  saveRetentionPolicy,
} from '../foundation/commerce/repo';
import { sales as salesTable } from '../foundation/db/u6-schema';
import { learningPlaybookEntries as u7PlaybookEntries } from '../foundation/db/u7-schema';
import {
  insertMetricFactIfAbsent,
  insertPlaybookEntry,
  insertPlaybookEvidenceRow,
  insertWeeklyAnalysis,
} from '../foundation/learning/repo';
import { eq } from 'drizzle-orm';

const PAUSED_PROJECT_KEY = 'Desk Kit';

export async function seedConsoleFixtures(db: Db, now: Date = new Date()): Promise<void> {
  const consoleTimingFixture =
    process.env.CONSOLE_TIMING_FIXTURE === '1' && process.env.SEED_CONSOLE_FIXTURE === '1';
  if (process.env.NODE_ENV === 'production' && !consoleTimingFixture) return;
  const seeded = await seedU1(db, now);
  const ownerId = seeded.ownerId;
  if (seeded.projectIds.length === 0) return;
  const repo = projectRepo(ownerId, { db, now: () => now });
  let projects = await repo.list();
  if (projects.length < 4) {
    const flat = await repo.create({
      name: 'Flat Metrics Studio',
      niche: 'Home coffee brewing for beginners',
      businessModel: 'content',
    });
    await connect(db, flat.projectId, {
      providerAccountId: '17841400000000002',
      username: '@flat.metrics',
      now,
    });
    projects = await repo.list();
  }
  const p1 = projects[0]!.projectId;
  const p2 = projects.find((p) => p.name === PAUSED_PROJECT_KEY)?.projectId ?? projects[1]!.projectId;
  const p3 = projects[2]!.projectId;
  const p4 = projects[3]!.projectId;

  // lifecycle: p2 paused, p1/p3/p4 Active
  for (const id of [p1, p2, p3, p4]) {
    const project = await repo.get(id as never);
    if (project?.lifecycle === 'Initializing') {
      await repo.setLifecycle(id as never, 'Active', '');
    }
  }
  const paused = await repo.get(p2 as never);
  if (paused?.lifecycle === 'Active') {
    await repo.setLifecycle(p2 as never, 'Paused', 'Owner paused fixture');
  }

  // U2 provider config and fresh quality evaluations for p1
  for (const [capability, estimateMinor] of [
    ['reasoning', 250],
    ['search', 100],
    ['render', 150],
  ] as const) {
    await db
      .insert(providerConfigs)
      .values({
        projectId: p1,
        capability,
        providers: [
          { provider: 'fixture-provider', model: `fixture-${capability}`, estimateMinor, supportsHardLimit: true },
        ],
        taskTypes: [],
      })
      .onConflictDoNothing();
    await db.insert(qualityEvaluations).values({
      capability,
      provider: 'fixture-provider',
      score: 0.92,
      basis: 'deterministic console fixture',
      evaluatedAt: new Date(now.getTime() - 60 * 60 * 1000),
      expiresAt: new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000),
    });
  }

  // U3 strategy chain on p1
  const reportId = randomUUID();
  await db.insert(researchReports).values({
    reportId,
    projectId: p1,
    niche: 'Personal finance for salaried Indians',
    status: 'Complete',
    provider: 'fixture-provider',
    model: 'fixture-search',
    createdAt: now,
  });
  const strategyId = randomUUID();
  await db.insert(strategies).values({
    strategyId,
    projectId: p1,
    reportId,
    niche: 'Personal finance for salaried Indians',
    audience: 'Salaried Indians building an emergency fund',
    offer: { kind: 'content', proposition: 'Practical money habits in plain language' },
    angle: 'Small weekly money wins',
    alternatives: [
      { title: 'Alt A', summary: 'Tax tips', tradeoff: 'Seasonal' },
      { title: 'Alt B', summary: 'Investing basics', tradeoff: 'Longer trust curve' },
    ],
    sources: [{ url: 'https://example.com/source', title: 'Fixture source', accessedAt: now.toISOString() }],
    createdAt: now,
  });
  const briefId = randomUUID();
  await db.insert(creativeBriefs).values({
    briefId,
    strategyId,
    projectId: p1,
    format: 'single_image',
    objective: 'Save regularly',
    keyMessage: 'Automate a small transfer',
    callToAction: 'Save this post',
    mustInclude: [],
    mustAvoid: [],
  });
  const planId = randomUUID();
  await db.insert(contentPlans).values({
    planId,
    projectId: p1,
    strategyId,
    objective: 'Weekly finance tips',
    createdAt: now,
  });
  const mediaId = randomUUID();
  await db.insert(mediaObjects).values({
    mediaId,
    projectId: p1,
    kind: 'image',
    key: `fixture/${p1}/${mediaId}`,
    bytes: 128,
    contentType: 'image/png',
    ownerKind: 'content_item',
    ownerId: 'fixture',
  });
  const itemId = randomUUID();
  await db.insert(contentItems).values({
    contentItemId: itemId,
    projectId: p1,
    planId,
    briefId,
    objective: 'Save regularly',
    format: 'single_image',
    caption: '#ad\nThe simplest budget template for freelancers',
    isAffiliate: true,
    disclosure: '#ad',
    media: [{ mediaId, order: 0 }],
    linkUrl: '/buy/fixture-listing',
    version: 1,
    contentHash: createHash('sha256').update(`fixture-item-${itemId}`).digest('hex'),
    state: 'Evaluating',
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(renderJobs).values({
    projectId: p1,
    contentItemId: itemId,
    format: 'single_image',
    renderer: 'local',
    status: 'Failed',
    failureReason: 'Fixture render failure',
    createdAt: now,
    finishedAt: now,
  });
  await db.insert(jobs).values({
    projectId: p1,
    kind: 'content_render',
    status: 'failed',
    payload: { contentItemId: itemId, format: 'single_image' },
    lastError: 'Fixture render failure',
    createdAt: now,
    startedAt: now,
    finishedAt: now,
  });
  await db.insert(contentEvaluations).values({
    projectId: p1,
    contentItemId: itemId,
    version: 1,
    contentHash: createHash('sha256').update('review-content').digest('hex'),
    hook: 0.9,
    relevance: 0.9,
    brand: 0.9,
    quality: 0.9,
    cta: 0.9,
    passed: true,
    failureReasons: [],
    rubricVersion: 'fixture',
    createdAt: now,
  });
  await db
    .insert(reviewItems)
    .values([
      {
        projectId: p1,
        kind: 'content',
        subjectId: itemId,
        contentHash: createHash('sha256').update('review-content').digest('hex'),
        version: 1,
        state: 'Waiting',
        preview: {
          format: 'single_image',
          caption: '#ad\nThe simplest budget template for freelancers',
          disclosure: '#ad',
          isAffiliate: true,
          linkUrl: '/buy/fixture-listing',
          media: [{ mediaId, order: 0 }],
        },
      },
      {
        projectId: p1,
        kind: 'listing',
        subjectId: 'fixture-listing',
        contentHash: createHash('sha256').update('review-listing').digest('hex'),
        version: 1,
        state: 'Waiting',
        preview: {
          title: 'Freelance Finance Kit',
          caption: 'Freelance Finance Kit',
          priceMinor: 49900,
          price: 49900,
          currency: 'INR',
          whatBuyerReceives: 'Template pack and checklist',
          linkUrl: '/buy/fixture-listing',
          disclosure: null,
          isAffiliate: false,
        },
      },
      {
        projectId: p1,
        kind: 'dm_reply',
        subjectId: 'fixture-conversation',
        contentHash: createHash('sha256').update('review-dm').digest('hex'),
        version: 1,
        state: 'Waiting',
        preview: { to: '@buyer-fixture', text: 'Here is the free checklist you asked for.' },
      },
      {
        projectId: p1,
        kind: 'plan_change',
        subjectId: 'fixture-plan-change',
        contentHash: createHash('sha256').update('review-plan').digest('hex'),
        version: 1,
        state: 'Waiting',
        preview: {
          current: 'Weekly tips',
          proposed: 'Weekly tips with one case study',
          scope: 'angle',
          evidence: { decisionId: 'fixture-decision', observed: 'saves low', expected: 'saves up' },
        },
      },
      {
        projectId: p4,
        kind: 'niche_change',
        subjectId: 'fixture-niche-change',
        contentHash: createHash('sha256').update('review-niche').digest('hex'),
        version: 1,
        state: 'Waiting',
        preview: {
          current: 'Home coffee brewing',
          proposed: 'Manual espresso for small kitchens',
          scope: 'niche',
          evidence: { decisionId: 'fixture-decision-2', observed: 'flat reach', expected: 'clearer angle' },
        },
      },
    ])
    .onConflictDoNothing();

  // DecisionRecord with proposedChange on p1 for "Prepare plan change"
  await db.insert(decisionRecords).values({
    decisionId: '11111111-1111-4111-8111-111111111111',
    projectId: p1,
    strategyId,
    state: 'Proposed',
    objective: 'Increase saves',
    hypothesis: 'Case studies lift saves',
    evidence: [{ note: 'fixture evidence' }],
    expected: 'Saves up',
    proposedChange: {
      scope: 'format',
      isNicheChange: false,
      current: 'Single image',
      proposed: 'Carousel with case study',
      evidence: { decisionId: '11111111-1111-4111-8111-111111111111', observed: 'saves low', expected: 'saves up' },
    },
    createdAt: now,
  }).onConflictDoNothing();

  // U6 commerce fixtures on p1
  const offer = await createOffer(db, {
    projectId: p1,
    kind: 'own_product',
    title: 'Freelance Finance Kit',
    description: 'Fixture product',
    priceMinor: 49900,
    currency: 'INR',
    at: now,
  });
  const listing = await createListingRow(db, {
    projectId: p1,
    offerId: offer.offerId,
    title: 'Freelance Finance Kit',
    priceMinor: 49900,
    currency: 'INR',
    whatBuyerReceives: 'Template pack and checklist',
    checkoutPath: '/buy/fixture-listing',
    contentHash: 'f'.repeat(64),
    state: 'Draft',
    at: now,
  });
  const buyer = await createBuyer(db, {
    projectId: p1,
    buyerRef: 'buyer-fixture-1',
    emailMasked: 'b***@example.invalid',
    at: now,
  });
  const checkout = await createCheckoutRow(db, {
    projectId: p1,
    listingId: listing.listingId,
    listingVersion: 1,
    listingContentHash: 'f'.repeat(64),
    provider: 'razorpay',
    providerRef: 'ref_fixture_console_1',
    amountMinor: 49900,
    currency: 'INR',
    state: 'Pending',
    expiresAt: new Date(now.getTime() + 86_400_000),
    createdAt: now,
  });
  const sale = await createSaleRow(db, {
    projectId: p1,
    checkoutId: checkout.checkoutId,
    listingId: listing.listingId,
    listingVersion: 1,
    listingContentHash: 'f'.repeat(64),
    buyerId: buyer.buyerId,
    provider: 'razorpay',
    providerPaymentId: 'pay_fixture_console_1',
    providerRef: 'payref_fixture_console_1',
    amountMinor: 49900,
    currency: 'INR',
    state: 'Paid',
    paidAt: now,
    at: now,
  });
  await db
    .update(salesTable)
    .set({ refundedMinor: 10000, state: 'PartiallyRefunded' })
    .where(eq(salesTable.saleId, sale.saleId));
  await createDelivery(db, {
    projectId: p1,
    saleId: sale.saleId,
    mediaId: randomUUID(),
    expiresAt: new Date(now.getTime() + 7 * 86_400_000),
    maxDownloads: 5,
    downloadCount: 2,
    state: 'Downloaded',
    issuedAt: now,
  });
  await createRefundRow(db, {
    projectId: p1,
    saleId: sale.saleId,
    provider: 'razorpay',
    amountMinor: 10000,
    reason: 'Fixture partial refund',
    operationKey: `u6r-${randomUUID()}`,
    state: 'Uncertain',
    dispatchStartedAt: now,
    requestedAt: now,
    updatedAt: now,
  }).catch(() => undefined);
  await insertCommissionImport(db, {
    projectId: p1,
    offerId: offer.offerId,
    source: 'owner_csv',
    status: 'confirmed',
    amountMinor: 12000,
    currency: 'INR',
    periodStart: now,
    periodEnd: now,
    rowRef: 'fixture-commission-confirmed',
    importedAt: now,
  });
  await insertCommissionImport(db, {
    projectId: p1,
    offerId: offer.offerId,
    source: 'program_report',
    status: 'estimate',
    amountMinor: 5000,
    currency: 'INR',
    periodStart: now,
    periodEnd: now,
    rowRef: 'fixture-commission-estimate',
    importedAt: now,
  });
  await createContentDealRow(db, {
    projectId: p1,
    offerId: offer.offerId,
    clientRef: 'client-fixture-1',
    title: 'Launch bundle',
    deliverables: [
      { name: 'Reel', approvedAt: now.toISOString(), approvedBy: 'Owner' },
      { name: 'Carousel' },
    ],
    amountMinor: 250000,
    currency: 'INR',
    state: 'Active',
    ownerConfirmedPayment: true,
    ownerConfirmedAt: now,
    at: now,
  });
  await saveRetentionPolicy(db, p1, {
    dataType: 'buyer_contact',
    retentionDays: 30,
    action: 'delete',
    at: now,
  });
  await createDataRequest(db, {
    projectId: p1,
    kind: 'export',
    subjectRef: 'buyer-fixture-1',
    format: 'json',
    state: 'ExportReady',
    at: now,
  });

  // U7 fixtures
  await insertMetricFactIfAbsent(db, {
    projectId: p1,
    factId: 'fixture-sale-camp-1',
    kind: 'sale',
    occurredAt: now,
    payload: { campaignId: 'camp-launch', campaignName: 'Launch A', revenueMinor: 49900 },
    recordedAt: now,
  });
  await insertMetricFactIfAbsent(db, {
    projectId: p1,
    factId: 'fixture-spend-camp-1',
    kind: 'spend',
    occurredAt: now,
    payload: { campaignId: 'camp-launch', campaignName: 'Launch A', amountMinor: 20000 },
    recordedAt: now,
  });
  await insertMetricFactIfAbsent(db, {
    projectId: p1,
    factId: 'fixture-reach-1',
    kind: 'reach',
    occurredAt: now,
    payload: { value: 120 },
    recordedAt: now,
  });
  const playbookActive = await insertPlaybookEntry(db, {
    projectId: p1,
    patternKey: 'weak_gate:clicks',
    kind: 'weak_gate',
    gate: 'clicks',
    pattern: 'Clicks are the weakest gate; tighten the hook and CTA.',
    confidence: 'medium',
    state: 'Active',
    now,
  });
  await insertPlaybookEvidenceRow(db, {
    projectId: p1,
    playbookEntryId: playbookActive.entryId,
    decisionId: '11111111-1111-4111-8111-111111111111',
    observed: 'clicks rate 0.05',
    expected: 'clicks rate 0.08',
    outcome: 'improved',
    recordedAt: now,
  });
  await db
    .insert(u7PlaybookEntries)
    .values({
      projectId: p1,
      patternKey: 'retired:old_hook',
      kind: 'hook',
      gate: null,
      pattern: 'Old hook pattern (retired)',
      confidence: 'low',
      state: 'Retired',
      retiredAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  await insertWeeklyAnalysis(db, {
    projectId: p1,
    weekKey: '2026-W50',
    windowStart: new Date(now.getTime() - 7 * 86_400_000),
    windowEnd: now,
    state: 'NotEnoughData',
    patternSummary: 'not enough data',
    now,
  }).catch(() => undefined);
  await insertWeeklyAnalysis(db, {
    projectId: p4,
    weekKey: '2026-W50',
    windowStart: new Date(now.getTime() - 7 * 86_400_000),
    windowEnd: now,
    state: 'Ready',
    weakestGate: 'clicks',
    gateNumbers: {
      reach: 100,
      engagement: 20,
      clicks: 1,
      sales: 0,
      rates: { engagement: 0.2, clicks: 0.05, sales: 0 },
      factsUsed: 5,
    },
    ownerInputRequired: true,
    ownerQuestion: 'What should we try next for clicks?',
    now,
  }).catch(() => undefined);
}
