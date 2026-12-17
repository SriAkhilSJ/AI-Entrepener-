/**
 * Canonical content hashing (plan Step 1): C10 publish/DM, C9 refund, generic
 * review kinds, format mapping, sorted-key determinism and the fixed cross-unit
 * vectors U5/U6 must match. Pure unit tests, no database.
 */

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  CONTRACT_HASH_VECTORS_V1,
  CONTENT_FORMATS,
  DM_HASH_VECTOR_V1,
  PLAN_CHANGE_HASH_VECTOR_V1,
  PUBLISH_HASH_VECTOR_V1,
  PUBLISH_KINDS,
  PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1,
  REFUND_HASH_VECTOR_V1,
  canonicalPublishInput,
  canonicalStringify,
  dmContentHash,
  formatToPublishKind,
  publishContentHash,
  refundContentHash,
  reviewContentHash,
  sha256Hex,
  type ContentPublishInput,
  type PublishInput,
} from '../../src/shared/contracts/v1';

describe('format mapping and canonical publish input', () => {
  it('explicitly maps the three content formats to C10 publish kinds', () => {
    expect(formatToPublishKind).toEqual({
      single_image: 'image',
      carousel: 'carousel',
      reel: 'reel',
    });
    expect(CONTENT_FORMATS).toEqual(['single_image', 'carousel', 'reel']);
    expect(PUBLISH_KINDS).toEqual(['image', 'carousel', 'reel']);
  });

  it('maps single_image to image and never passes single_image into the C10 payload', () => {
    const fromFormat = canonicalPublishInput({
      format: 'single_image',
      caption: 'One page budget.',
      media: [{ mediaId: 'media-1', order: 0 }],
    });
    expect(fromFormat.kind).toBe('image');
    expect(JSON.stringify(fromFormat)).toBe(
      '{"caption":"One page budget.","kind":"image","media":[{"mediaId":"media-1","order":0}]}',
    );

    const fromKind = canonicalPublishInput({
      kind: 'image',
      caption: 'One page budget.',
      media: [{ mediaId: 'media-1', order: 0 }],
    });
    expect(fromKind).toEqual(fromFormat);

    // Even a stray single_image passed in kind is mapped, not emitted.
    const defensive = canonicalPublishInput({
      kind: 'single_image',
      caption: 'One page budget.',
      media: [{ mediaId: 'media-1', order: 0 }],
    } as unknown as PublishInput);
    expect(defensive.kind).toBe('image');
    expect(JSON.stringify(defensive)).not.toContain('single_image');
  });

  it('builds exactly the C10 payload with all fields present and keys sorted at every level', () => {
    const canonical = canonicalPublishInput({
      format: 'carousel',
      caption: 'Five ways to save in your first salary month. #ad',
      media: [
        { mediaId: 'media-b', order: 1, altText: 'Second slide' },
        { mediaId: 'media-a', order: 0 },
      ],
      firstComment: 'Save this for month end',
      locationId: 'loc-42',
    });
    expect(JSON.stringify(canonical)).toBe(
      '{"caption":"Five ways to save in your first salary month. #ad","firstComment":"Save this for month end","kind":"carousel","locationId":"loc-42","media":[{"mediaId":"media-a","order":0},{"altText":"Second slide","mediaId":"media-b","order":1}]}',
    );
    expect(Object.keys(canonical)).toEqual([
      'caption',
      'firstComment',
      'kind',
      'locationId',
      'media',
    ]);
    expect(Object.keys(canonical.media[0] ?? {})).toEqual(['mediaId', 'order']);
    expect(Object.keys(canonical.media[1] ?? {})).toEqual(['altText', 'mediaId', 'order']);
  });

  it('omits absent optional fields and includes them only when not undefined', () => {
    const minimal: ContentPublishInput = {
      format: 'single_image',
      caption: 'One page budget.',
      media: [{ mediaId: 'media-1', order: 0 }],
    };
    const canonical = canonicalPublishInput(minimal);
    expect('firstComment' in canonical).toBe(false);
    expect('locationId' in canonical).toBe(false);
    expect('altText' in (canonical.media[0] ?? {})).toBe(false);

    const explicitUndefined = canonicalPublishInput({
      ...minimal,
      firstComment: undefined,
      locationId: undefined,
      media: [{ mediaId: 'media-1', order: 0, altText: undefined }],
    });
    expect(JSON.stringify(explicitUndefined)).toBe(JSON.stringify(canonical));
    expect(publishContentHash(explicitUndefined)).toBe(publishContentHash(minimal));

    const withOptional = canonicalPublishInput({
      ...minimal,
      firstComment: '',
      locationId: '',
      media: [{ mediaId: 'media-1', order: 0, altText: '' }],
    });
    // An empty string is present (not undefined), so the key is included.
    expect('firstComment' in withOptional).toBe(true);
    expect('locationId' in withOptional).toBe(true);
    expect('altText' in (withOptional.media[0] ?? {})).toBe(true);
    expect(publishContentHash(withOptional)).not.toBe(publishContentHash(minimal));
  });

  it('sorts media by ascending order and is independent of input media order', () => {
    const media = [
      { mediaId: 'slide-2', order: 2, altText: 'Third' },
      { mediaId: 'slide-0', order: 0 },
      { mediaId: 'slide-1', order: 1, altText: 'Second' },
    ];
    const ordered: PublishInput = { kind: 'carousel', caption: 'Slides', media };
    const reversed: PublishInput = { kind: 'carousel', caption: 'Slides', media: [...media].reverse() };
    const shuffled: PublishInput = {
      kind: 'carousel',
      caption: 'Slides',
      media: [media[1]!, media[0]!, media[2]!],
    };

    const canonical = canonicalPublishInput(ordered);
    expect(canonical.media.map((entry) => entry.mediaId)).toEqual([
      'slide-0',
      'slide-1',
      'slide-2',
    ]);
    expect(publishContentHash(ordered)).toBe(publishContentHash(reversed));
    expect(publishContentHash(ordered)).toBe(publishContentHash(shuffled));
  });

  it('does not mutate the input or its media array', () => {
    const media = [
      { mediaId: 'b', order: 1, altText: 'B' },
      { mediaId: 'a', order: 0 },
    ];
    const input: PublishInput = {
      kind: 'carousel',
      caption: 'Caption',
      media,
      locationId: 'loc-1',
    };
    const snapshot = JSON.stringify(input);
    const first = publishContentHash(input);
    const second = publishContentHash(input);

    expect(first).toBe(second);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(input.media).toBe(media);
    expect(input.media.map((entry) => entry.mediaId)).toEqual(['b', 'a']);
  });

  it('produces the same hash for format input and kind input', () => {
    const formatInput: ContentPublishInput = {
      format: 'reel',
      caption: 'A reel caption #ad',
      media: [{ mediaId: 'video-1', order: 0 }],
      firstComment: 'Comment',
      locationId: 'loc-9',
    };
    const kindInput: PublishInput = {
      kind: 'reel',
      caption: 'A reel caption #ad',
      media: [{ mediaId: 'video-1', order: 0 }],
      firstComment: 'Comment',
      locationId: 'loc-9',
    };
    expect(publishContentHash(formatInput)).toBe(publishContentHash(kindInput));
  });
});

describe('canonicalStringify', () => {
  it('sorts object keys at every level deterministically without mutating input', () => {
    const value = {
      z: 1,
      a: { y: 2, b: 3 },
      list: [
        { d: 4, c: 5 },
        'plain',
      ],
    };
    const before = JSON.stringify(value);
    expect(canonicalStringify(value)).toBe(
      '{"a":{"b":3,"y":2},"list":[{"c":5,"d":4},"plain"],"z":1}',
    );
    expect(JSON.stringify(value)).toBe(before);
    expect(canonicalStringify(value)).toBe(canonicalStringify(value));
  });

  it('omits undefined object properties and preserves arrays', () => {
    expect(canonicalStringify({ b: undefined, a: 1, c: [3, 1, 2] })).toBe(
      '{"a":1,"c":[3,1,2]}',
    );
  });

  it('matches JSON.stringify on the already-sorted canonical publish input', () => {
    const canonical = canonicalPublishInput(PUBLISH_HASH_VECTOR_V1.input);
    expect(JSON.stringify(canonical)).toBe(canonicalStringify(canonical));
  });
});

describe('fixed cross-unit hash vectors (U4, U5, U6 must agree)', () => {
  it('C10 publish vector with all optional fields and sorted media', () => {
    expect(PUBLISH_HASH_VECTOR_V1.canonical).toBe(
      '{"caption":"Five ways to save in your first salary month. #ad","firstComment":"Save this for month end","kind":"carousel","locationId":"loc-42","media":[{"mediaId":"media-a","order":0},{"altText":"Second slide","mediaId":"media-b","order":1}]}',
    );
    expect(publishContentHash(PUBLISH_HASH_VECTOR_V1.input)).toBe(
      'b83fa2c27dae92b165b5d38cdb2e8f644bca717525440c6389b86a574e8bf318',
    );
    expect(publishContentHash(PUBLISH_HASH_VECTOR_V1.input)).toBe(PUBLISH_HASH_VECTOR_V1.hash);
    expect(CONTRACT_HASH_VECTORS_V1.publishCarousel.hash).toBe(
      'b83fa2c27dae92b165b5d38cdb2e8f644bca717525440c6389b86a574e8bf318',
    );
  });

  it('C10 single_image vector maps to image and omits absent optionals', () => {
    expect(PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1.canonical).toBe(
      '{"caption":"One page budget.","kind":"image","media":[{"mediaId":"media-1","order":0}]}',
    );
    expect(publishContentHash(PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1.input)).toBe(
      '45481d3b751fb43a4f8e931485f80f8aeac5ddf428af80690643f975b8aa6860',
    );
    expect(CONTRACT_HASH_VECTORS_V1.publishSingleImage.hash).toBe(
      '45481d3b751fb43a4f8e931485f80f8aeac5ddf428af80690643f975b8aa6860',
    );
  });

  it('C10 DM reply vector hashes JSON.stringify({to, text}) literally in to then text order', () => {
    expect(DM_HASH_VECTOR_V1.canonical).toBe(
      '{"to":"ig-user-1","text":"Here is the link: /go/abc"}',
    );
    expect(JSON.stringify(DM_HASH_VECTOR_V1.input)).toBe(DM_HASH_VECTOR_V1.canonical);
    expect(dmContentHash(DM_HASH_VECTOR_V1.input)).toBe(
      '676698b04b4bdaddf5fcda81141e3d4c57d7826f85352cd72a687a73f90effbf',
    );
    expect(dmContentHash(DM_HASH_VECTOR_V1.input)).toBe(DM_HASH_VECTOR_V1.hash);
    expect(CONTRACT_HASH_VECTORS_V1.dm.hash).toBe(
      '676698b04b4bdaddf5fcda81141e3d4c57d7826f85352cd72a687a73f90effbf',
    );
    expect(
      sha256Hex('dm:v1:' + JSON.stringify({ to: DM_HASH_VECTOR_V1.input.to, text: DM_HASH_VECTOR_V1.input.text })),
    ).toBe(DM_HASH_VECTOR_V1.hash);
  });

  it('C9 refund vector hashes saleId and amountMinor', () => {
    expect(refundContentHash(REFUND_HASH_VECTOR_V1.saleId, REFUND_HASH_VECTOR_V1.amountMinor)).toBe(
      '18838dd38bd49425b1600dfa1f64395f45ab4edda310bc6f37f62300bb6275a8',
    );
    expect(CONTRACT_HASH_VECTORS_V1.refund.hash).toBe(
      '18838dd38bd49425b1600dfa1f64395f45ab4edda310bc6f37f62300bb6275a8',
    );
    expect(refundContentHash('sale-123', 49_900)).toBe('18838dd38bd49425b1600dfa1f64395f45ab4edda310bc6f37f62300bb6275a8');
  });

  it('generic review kind vector uses the kind:v1: sorted-JSON formula', () => {
    expect(
      reviewContentHash(PLAN_CHANGE_HASH_VECTOR_V1.kind, PLAN_CHANGE_HASH_VECTOR_V1.preview),
    ).toBe('9774e2c8f1bd96dc7fbed2c3472e80a1b1637c5063f148a6bd84c6a934f71957');
    expect(CONTRACT_HASH_VECTORS_V1.planChange.hash).toBe(
      '9774e2c8f1bd96dc7fbed2c3472e80a1b1637c5063f148a6bd84c6a934f71957',
    );
  });
});

describe('formula details and edge cases', () => {
  it('hash formulas match their documented prefixes exactly', () => {
    const canonical = canonicalPublishInput(PUBLISH_HASH_VECTOR_V1.input);
    expect(publishContentHash(PUBLISH_HASH_VECTOR_V1.input)).toBe(
      sha256Hex(`publish:v1:${JSON.stringify(canonical)}`),
    );
    expect(dmContentHash({ to: 'u', text: 't' })).toBe(
      sha256Hex('dm:v1:' + JSON.stringify({ to: 'u', text: 't' })),
    );
    expect(refundContentHash('sale-9', 250)).toBe(
      createHash('sha256').update('refund:sale-9:250', 'utf8').digest('hex'),
    );
  });

  it('changes the publish hash when any public field changes', () => {
    const base: PublishInput = {
      kind: 'carousel',
      caption: 'Caption',
      media: [
        { mediaId: 'a', order: 0 },
        { mediaId: 'b', order: 1 },
      ],
    };
    const baseline = publishContentHash(base);
    expect(publishContentHash({ ...base, caption: 'Caption!' })).not.toBe(baseline);
    expect(
      publishContentHash({
        ...base,
        media: [
          { mediaId: 'a', order: 0, altText: 'Alt' },
          { mediaId: 'b', order: 1 },
        ],
      }),
    ).not.toBe(baseline);
    expect(publishContentHash({ ...base, firstComment: 'First' })).not.toBe(baseline);
    expect(publishContentHash({ ...base, locationId: 'loc' })).not.toBe(baseline);
    expect(
      publishContentHash({
        ...base,
        media: [
          { mediaId: 'a', order: 0 },
          { mediaId: 'c', order: 1 },
        ],
      }),
    ).not.toBe(baseline);
    expect(publishContentHash({ ...base, kind: 'image' })).not.toBe(baseline);
  });

  it('DM hash covers the whole response text, not only a shared link', () => {
    const link = 'https://example.com/go/abc';
    const short = dmContentHash({ to: 'ig-user-1', text: link });
    const longer = dmContentHash({ to: 'ig-user-1', text: `Here you go: ${link}` });
    expect(short).not.toBe(longer);
    expect(dmContentHash({ to: 'ig-user-2', text: link })).not.toBe(short);
  });

  it('refund hash depends on both saleId and amountMinor', () => {
    expect(refundContentHash('sale-1', 100)).not.toBe(refundContentHash('sale-2', 100));
    expect(refundContentHash('sale-1', 100)).not.toBe(refundContentHash('sale-1', 101));
  });

  it('reviewContentHash sorts preview keys and refuses dedicated kinds', () => {
    expect(reviewContentHash('listing', { b: 2, a: 1 })).toBe(
      reviewContentHash('listing', { a: 1, b: 2 }),
    );
    expect(() =>
      reviewContentHash('content' as unknown as 'listing', { a: 1 }),
    ).toThrow(/dedicated content hash/i);
    expect(() =>
      reviewContentHash('dm_reply' as unknown as 'listing', { a: 1 }),
    ).toThrow(/dedicated content hash/i);
    expect(() =>
      reviewContentHash('refund' as unknown as 'listing', { a: 1 }),
    ).toThrow(/dedicated content hash/i);
  });

  it('throws on an unknown format or publish kind', () => {
    expect(() =>
      publishContentHash({
        format: 'story' as unknown as ContentPublishInput['format'],
        caption: 'c',
        media: [],
      }),
    ).toThrow(/Unknown content format/i);
    expect(() =>
      publishContentHash({ kind: 'gif' as unknown as PublishInput['kind'], caption: 'c', media: [] }),
    ).toThrow(/Unknown publish kind/i);
  });

  it('hashes a 100 KB payload within 10 ms (NFR17.6)', () => {
    const big: ContentPublishInput = {
      format: 'carousel',
      caption: 'x'.repeat(100_000),
      media: [{ mediaId: 'media-1', order: 0 }],
    };
    // Warm up the JIT and hash path once, then measure the average of 5 runs.
    publishContentHash(big);
    const runs = 5;
    const started = performance.now();
    for (let index = 0; index < runs; index += 1) {
      publishContentHash(big);
    }
    const averageMs = (performance.now() - started) / runs;
    expect(averageMs).toBeLessThanOrEqual(10);
  });
});
