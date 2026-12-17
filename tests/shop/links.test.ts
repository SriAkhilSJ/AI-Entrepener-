/**
 * The redirect (u4-shop, plan Step 8, BR3.1, BR4.4).
 *
 * The one assertion that matters: the destination is a value **this unit stored**.
 * A query parameter is not read at all, so `?url=https://evil.example` changes
 * nothing — and a click never writes money.
 *
 * The route is driven directly, because "ignored entirely" is a property of the
 * handler a browser reaches, not of a helper beside it.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearFacts, closeTestDb, freshDb, openTestDb, NOW } from '../setup';
import type { Db } from '../../src/db/client';
import { clickOuts, sales, salesFacts } from '../../src/db/schema';
import { ensureBuyToken, openLink, recordAffiliateLink, appOrigin } from '../../src/foundation/shop/links';
import { GET } from '../../src/app/go/[token]/route';
import { affiliateTokenFor, approvedListing, clearShop, readyProduct } from './fixtures';

let db: Db;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  await freshDb(db);
  await clearFacts(db);
  await clearShop(db);
});

function goRequest(token: string, query = ''): Request {
  return new Request(`http://127.0.0.1:3100/go/${token}${query}`, {
    method: 'GET',
    headers: { 'x-forwarded-for': '203.0.113.7' },
  });
}

async function facts() {
  return db.select().from(salesFacts);
}

describe('a buy token', () => {
  it('records one click-out and sends the visitor to our own buy page', async () => {
    const product = await readyProduct(db, NOW);

    const response = await GET(goRequest(product.token), { params: Promise.resolve({ token: product.token }) });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`${appOrigin()}/buy/${product.token}`);

    const clicks = await db.select().from(clickOuts);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.linkToken).toBe(product.token);
  });
});

describe('an affiliate token', () => {
  it('records one click-out and redirects to the stored https target', async () => {
    const listing = await approvedListing(db, NOW);
    await affiliateTokenFor(db, {
      token: 'affiliate-token-0001',
      targetUrl: 'https://merchant.example.org/deal',
      platform: 'amazon',
      queueItemId: listing.queueItemId,
    });

    const response = await GET(goRequest('affiliate-token-0001'), {
      params: Promise.resolve({ token: 'affiliate-token-0001' }),
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://merchant.example.org/deal');

    const clicks = await db.select().from(clickOuts);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.platform).toBe('amazon');
    expect(clicks[0]?.targetUrl).toBe('https://merchant.example.org/deal');
  });

  it('refuses an affiliate target that is not https', async () => {
    const result = await recordAffiliateLink(db, { targetUrl: 'http://plain.example.org/x', platform: 'amazon' });
    expect(result.ok).toBe(false);
    expect(await db.select().from(clickOuts)).toHaveLength(0);
  });

  it('refuses an affiliate link with no paying platform', async () => {
    const result = await recordAffiliateLink(db, { targetUrl: 'https://merchant.example.org/x', platform: '  ' });
    expect(result.ok).toBe(false);
  });
});

describe('a query parameter', () => {
  it('changes nothing, for a buy token', async () => {
    const product = await readyProduct(db, NOW);
    const response = await GET(goRequest(product.token, '?url=https://evil.example'), {
      params: Promise.resolve({ token: product.token }),
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`${appOrigin()}/buy/${product.token}`);
    expect(response.headers.get('location')).not.toContain('evil.example');
  });

  it('changes nothing, for an affiliate token', async () => {
    await affiliateTokenFor(db, {
      token: 'affiliate-token-0002',
      targetUrl: 'https://merchant.example.org/stored',
      platform: 'amazon',
    });
    const response = await GET(goRequest('affiliate-token-0002', '?url=https://evil.example'), {
      params: Promise.resolve({ token: 'affiliate-token-0002' }),
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://merchant.example.org/stored');
  });

  it('is ignored by the macro-level handler too: only the stored target is read', async () => {
    const product = await readyProduct(db, NOW);
    const opened = await openLink(db, { token: product.token, at: NOW });
    expect(opened.ok && opened.value.redirectTo).toBe(`${appOrigin()}/buy/${product.token}`);
  });
});

describe('a click-out', () => {
  it('never creates a sale and never writes a sale, delivery or refund fact', async () => {
    const product = await readyProduct(db, NOW);
    await GET(goRequest(product.token), { params: Promise.resolve({ token: product.token }) });

    expect(await db.select().from(sales)).toHaveLength(0);
    const written = await facts();
    expect(written.filter((fact) => fact.kind !== 'click_out')).toHaveLength(0);

    const clickFact = written.find((fact) => fact.kind === 'click_out');
    expect(clickFact?.amount).toBe(0);
    expect(clickFact?.saleIdRef).toBeNull();
  });

  it('is not recorded for a token that does not exist', async () => {
    const response = await GET(goRequest('no-such-token'), { params: Promise.resolve({ token: 'no-such-token' }) });
    expect(response.status).toBe(404);
    expect(await db.select().from(clickOuts)).toHaveLength(0);
  });
});

describe('the buy token', () => {
  it('is made once and stays the same', async () => {
    const listing = await approvedListing(db, NOW);
    const first = await ensureBuyToken(db, listing.queueItemId);
    const second = await ensureBuyToken(db, listing.queueItemId);
    expect(first.ok && first.value.created).toBe(true);
    expect(second.ok && second.value.created).toBe(false);
    if (first.ok && second.ok) {
      expect(second.value.token).toBe(first.value.token);
      expect(second.value.buyUrl).toBe(`${appOrigin()}/go/${first.value.token}`);
    }
  });
});
