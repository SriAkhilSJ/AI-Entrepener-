/** C10 client interface, adapter failure mapping and marker determinism. */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import {
  createInstagramClient,
  dmOperationMarker,
  InstagramClientError,
  publicationOperationMarker,
  RECENT_MEDIA_PAGE_LIMIT,
  RECENT_MESSAGE_PAGE_LIMIT,
} from '../../src/foundation/instagram/client';
import { closeTestDb, openTestDb } from '../setup';
import { NOW, seedInstagram, makeFakeClient, type InstagramFixture } from './helpers';

let db: Db;
let fx: InstagramFixture;

beforeAll(async () => {
  db = await openTestDb();
});
afterAll(async () => {
  await closeTestDb();
});
beforeEach(async () => {
  fx = await seedInstagram(db);
});

const auth = {
  authorizationId: 'a1',
  projectId: 'p1',
  approvalId: 'ap1',
  contentHash: 'h',
  action: 'publish' as const,
  subjectId: 's',
  amountMinor: null,
  version: 1,
  expiresAt: NOW.toISOString(),
  singleUse: true,
  consumedAt: null,
};

describe('InstagramClient stub and adapter', () => {
  it('stub seam exposes all C10 methods and records calls without live network', async () => {
    const client = makeFakeClient();
    const result = await client.publish('p', { kind: 'image', caption: 'c', media: [] }, auth, 'op');
    expect(result.publicationId).toMatch(/^ig-post-/);
    expect(client.calls.publish).toHaveLength(1);
    await client.sendDm('p', 'to', 'text', auth, 'op');
    expect(client.calls.sendDm).toHaveLength(1);
    expect(await client.fetchInsights('p', NOW.toISOString())).toEqual([]);
    expect(await client.fetchComments('p', NOW.toISOString())).toEqual([]);
    const media = await client.listRecentMedia('p', NOW.toISOString(), NOW.toISOString());
    expect(media.complete).toBe(true);
    const messages = await client.listRecentMessages('p', 'conv', NOW.toISOString(), NOW.toISOString());
    expect(messages.complete).toBe(true);
  });

  it('builds deterministic local-only operation markers truncated to 24 hex chars', () => {
    const a = publicationOperationMarker('project-1', 'op-1');
    const b = publicationOperationMarker('project-1', 'op-1');
    const diff = publicationOperationMarker('project-1', 'op-2');
    expect(a).toBe(b);
    expect(a).not.toBe(diff);
    expect(a).toMatch(/^[0-9a-f]{24}$/);
    expect(dmOperationMarker('project-1', 'op-1')).toMatch(/^[0-9a-f]{24}$/);
  });

  it('maps rate limit, revoked token and server errors from the adapter', async () => {
    let calls = 0;
    const responses = [
      new Response(JSON.stringify({ error: { code: 4, message: 'rate', retry_after: 12 } }), { status: 429 }),
      new Response(JSON.stringify({ error: { code: 190, message: 'token' } }), { status: 401 }),
      new Response(JSON.stringify({ error: { code: 500, message: 'oops' } }), { status: 503 }),
    ];
    const fetchImpl = (async () => responses[calls++]!) as unknown as typeof fetch;
    const client = createInstagramClient({
      getToken: async () => 'secret-token-value',
      fetchImpl,
      timeoutMs: 1000,
    });
    await expect(client.publish('p', { kind: 'image', caption: 'c', media: [] }, auth, 'op')).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 12,
    });
    await expect(client.publish('p', { kind: 'image', caption: 'c', media: [] }, auth, 'op')).rejects.toMatchObject({
      code: 'TOKEN_REVOKED',
    });
    await expect(client.publish('p', { kind: 'image', caption: 'c', media: [] }, auth, 'op')).rejects.toMatchObject({
      code: 'UNKNOWN_OUTCOME',
    });
  });

  it('uses provider-returned fields for reconciliation lists and documents pagination/visibility limits', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      if (url.includes('/media')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'media-1',
                caption: 'c',
                media_type: 'IMAGE',
                media_product_type: null,
                permalink: 'https://instagram.example/p/1',
                timestamp: NOW.toISOString(),
              },
            ],
            paging: { cursors: { after: 'cursor-2' }, next: 'https://next' },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'msg-1',
              created_time: NOW.toISOString(),
              from: { id: 'account' },
              to: [{ id: 'buyer' }],
              message: 'hello',
            },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const client = createInstagramClient({ getToken: async () => 't', fetchImpl });
    const media = await client.listRecentMedia('p', NOW.toISOString(), NOW.toISOString());
    expect(media.complete).toBe(false);
    expect(media.nextCursor).toBe('cursor-2');
    expect(media.items[0]).toMatchObject({ providerMediaId: 'media-1', caption: 'c', mediaType: 'IMAGE' });
    expect(urls[0]).toContain(`limit=${RECENT_MEDIA_PAGE_LIMIT}`);
    expect(decodeURIComponent(urls[0]!)).toContain('fields=id,caption,media_type,media_product_type,permalink,timestamp');
    const messages = await client.listRecentMessages('p', 'buyer', NOW.toISOString(), NOW.toISOString());
    expect(messages.complete).toBe(true);
    expect(messages.items[0]).toMatchObject({ providerMessageId: 'msg-1', text: 'hello', toRef: 'buyer' });
    expect(urls[1]).toContain(`limit=${RECENT_MESSAGE_PAGE_LIMIT}`);
    expect(RECENT_MESSAGE_PAGE_LIMIT).toBe(20);
  });

  it('mounts incomplete/failed provider listings as RECONCILIATION_UNAVAILABLE and aborts timeouts', async () => {
    const fetchImpl = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    const client = createInstagramClient({ getToken: async () => 't', fetchImpl });
    await expect(
      client.listRecentMedia('p', NOW.toISOString(), NOW.toISOString()),
    ).rejects.toMatchObject({ code: 'RECONCILIATION_UNAVAILABLE' });
    await expect(
      client.listRecentMessages('p', 'conv', NOW.toISOString(), NOW.toISOString()),
    ).rejects.toMatchObject({ code: 'RECONCILIATION_UNAVAILABLE' });

    const hangingFetch = ((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }) as unknown as typeof fetch;
    const hangingClient = createInstagramClient({
      getToken: async () => 't',
      fetchImpl: hangingFetch,
      timeoutMs: 5,
    });
    await expect(
      hangingClient.publish('p', { kind: 'image', caption: 'c', media: [] }, auth, 'op'),
    ).rejects.toBeInstanceOf(InstagramClientError);
  });
});
