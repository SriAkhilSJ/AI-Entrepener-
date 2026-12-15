/** W5 affiliate links & tracked /go redirects. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { auditEntries } from '../../src/foundation/db/schema';
import { clickOuts as retiredClickOuts, linkTokens as retiredLinkTokens } from '../../src/db/schema';
import { commerceClickOuts, commerceFactOutbox } from '../../src/foundation/db/u6-schema';
import {
  createAffiliateLinkService,
  mintAffiliateToken,
  resolveGoRedirect,
} from '../../src/foundation/commerce/affiliate';
import { clickFactId } from '../../src/foundation/commerce/outbox';
import { closeTestDb, openTestDb } from '../setup';
import {
  NOW,
  PROJECT_A,
  PROJECT_B,
  captureLogger,
  insertAffiliateLinkRow,
  seedCommerce,
  type CommerceFixture,
} from './helpers';

let db: Db;
let fx: CommerceFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedCommerce(db);
});

describe('affiliate links and /go', () => {
  it('creates an active link for a same-project affiliate offer with a crypto-random unique token', async () => {
    const created = await createAffiliateLinkService(
      db,
      {
        projectId: PROJECT_A,
        offerId: fx.affiliateOfferA,
        targetUrl: 'https://partner.example/offer?ref=abc',
        program: 'partner',
      },
      { now: () => NOW },
    );
    expect(created.goPath).toBe(`/go/${created.token}`);
    expect(created.token.length).toBeGreaterThanOrEqual(32);
    expect(created.token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(created.link).toMatchObject({ active: true, targetUrl: 'https://partner.example/offer?ref=abc' });
    expect(mintAffiliateToken()).not.toBe(mintAffiliateToken());
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((row) => row.action === 'affiliate_link.created')).toBe(true);
  });

  it('validates affiliate offer kind, absolute http/https URL and refuses credentials/secrets', async () => {
    await expect(
      createAffiliateLinkService(db, {
        projectId: PROJECT_A,
        offerId: fx.offerA, // own_product, not affiliate
        targetUrl: 'https://partner.example/x',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createAffiliateLinkService(db, {
        projectId: PROJECT_A,
        offerId: fx.affiliateOfferA,
        targetUrl: 'ftp://partner.example/x',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createAffiliateLinkService(db, {
        projectId: PROJECT_A,
        offerId: fx.affiliateOfferA,
        targetUrl: 'not a url',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createAffiliateLinkService(db, {
        projectId: PROJECT_A,
        offerId: fx.affiliateOfferA,
        targetUrl: 'https://user:pass@partner.example/x',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      createAffiliateLinkService(db, {
        projectId: PROJECT_A,
        offerId: fx.affiliateOfferA,
        targetUrl: 'https://partner.example/x?api_key=123',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    // Foreign-project offer is NOT_FOUND.
    await expect(
      createAffiliateLinkService(db, {
        projectId: PROJECT_A,
        offerId: fx.offerB,
        targetUrl: 'https://partner.example/x',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('active /go token records one ClickOut + Pending outbox click in the same tx, returns 302 stored target, logs no token/PII', async () => {
    const link = await insertAffiliateLinkRow(db, {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      token: 'go-active-token-u6',
      targetUrl: 'https://partner.example/offer',
    });
    const { logger, lines } = captureLogger();
    const result = await resolveGoRedirect(db, link.token, { now: () => NOW, logger });
    expect(result).toEqual({
      handled: true,
      status: 302,
      location: 'https://partner.example/offer',
      linkId: link.linkId,
    });
    const clicks = await db.select().from(commerceClickOuts);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatchObject({
      projectId: PROJECT_A,
      linkId: link.linkId,
      source: 'own_go_redirect',
      occurredAt: NOW,
    });
    const outbox = await db.select().from(commerceFactOutbox);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.factId).toBe(clickFactId(PROJECT_A, clicks[0]!.clickId));
    expect(outbox[0]).toMatchObject({ kind: 'click', state: 'Pending' });
    expect(outbox[0]?.payload).toEqual({
      source: 'own_go_redirect',
      clickId: clicks[0]!.clickId,
      linkId: link.linkId,
    });
    expect(lines.find((l) => l.event === 'shop.click')?.fields).toEqual({
      projectId: PROJECT_A,
      linkId: link.linkId,
      source: 'own_go_redirect',
    });
    expect(JSON.stringify(lines)).not.toContain(link.token);
    const audits = await db.select().from(auditEntries).where(eq(auditEntries.projectId, PROJECT_A));
    expect(audits.some((row) => row.action === 'click.recorded')).toBe(true);
    // Retired tables untouched by the U6 redirect.
    const retiredClicksBefore = (await db.select().from(retiredClickOuts)).length;
    await resolveGoRedirect(db, link.token, { now: () => NOW });
    expect((await db.select().from(retiredClickOuts)).length).toBe(retiredClicksBefore);
    expect(await db.select().from(retiredLinkTokens)).toHaveLength(0);
  });

  it('inactive token returns handled 404 with no click/outbox, unknown returns handled false for retired fallback', async () => {
    const inactive = await insertAffiliateLinkRow(db, {
      projectId: PROJECT_A,
      offerId: fx.affiliateOfferA,
      token: 'go-inactive-token-u6',
      active: false,
    });
    const inactiveResult = await resolveGoRedirect(db, inactive.token, { now: () => NOW });
    expect(inactiveResult).toEqual({ handled: true, status: 404 });
    const unknown = await resolveGoRedirect(db, 'go-unknown-token-u6', { now: () => NOW });
    expect(unknown).toEqual({ handled: false, status: 404 });
    expect(await db.select().from(commerceClickOuts)).toHaveLength(0);
    expect(await db.select().from(commerceFactOutbox)).toHaveLength(0);
  });

  it('keeps links project-scoped', async () => {
    const link = await insertAffiliateLinkRow(db, {
      projectId: PROJECT_B,
      offerId: fx.offerB,
      token: 'go-beta-token-u6',
    });
    const result = await resolveGoRedirect(db, link.token, { now: () => NOW });
    expect(result.handled).toBe(true);
    const clicks = await db.select().from(commerceClickOuts);
    expect(clicks[0]?.projectId).toBe(PROJECT_B);
  });
});
