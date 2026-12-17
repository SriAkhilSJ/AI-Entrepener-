/**
 * Shared v1 contract shapes and canonical content hashing (C9 approval/authorization,
 * C10 Instagram publish/DM).
 *
 * One module owns the canonical bytes for every hash-bound approval:
 *
 * - publish (kind `content`): `sha256("publish:v1:" + JSON.stringify(canonicalPublishInput))`
 * - DM reply: `sha256("dm:v1:" + JSON.stringify({to, text}))` with literal to-then-text order (not sorted)
 * - refund: `sha256("refund:" + saleId + ":" + amountMinor)`
 * - other review kinds: `sha256(kind + ":v1:" + canonical sorted JSON of preview)`
 *
 * `canonicalStringify` sorts object keys at every level and never mutates its input.
 * `canonicalPublishInput` maps the U4 content format explicitly (`single_image -> image`)
 * and sorts media by ascending `order`; optional `altText`, `firstComment` and
 * `locationId` are included only when present (not `undefined`), matching C10.
 *
 * U5 and U6 must import these functions unchanged rather than re-serializing the
 * payload, so a hash computed at content creation or authorization check is the
 * exact same digest everywhere. Fixed vectors are exported below and asserted in
 * `tests/content/hash.test.ts`.
 */

import { createHash } from 'node:crypto';

/* -------------------------------------------------------------------------- *
 * C10 and U4 content formats.
 * -------------------------------------------------------------------------- */

/** The three formats U4 produces (CreatorBrief.format uses the same vocabulary). */
export type ContentFormat = 'single_image' | 'carousel' | 'reel';

/** C10's PublishInput.kind vocabulary. `single_image` is never sent to C10. */
export type PublishKind = 'image' | 'carousel' | 'reel';

export const CONTENT_FORMATS: readonly ContentFormat[] = Object.freeze([
  'single_image',
  'carousel',
  'reel',
]);

export const PUBLISH_KINDS: readonly PublishKind[] = Object.freeze([
  'image',
  'carousel',
  'reel',
]);

/** Explicit mapping from U4's content format to C10's publish kind. */
export const formatToPublishKind: Readonly<Record<ContentFormat, PublishKind>> = Object.freeze({
  single_image: 'image',
  carousel: 'carousel',
  reel: 'reel',
});

/** One media reference in a publish payload (C10). */
export type MediaRef = {
  mediaId: string;
  order: number;
  altText?: string;
};

/** The one type both U4 and U5 hash (C10), exactly. */
export type PublishInput = {
  kind: PublishKind;
  caption: string;
  media: MediaRef[];
  firstComment?: string;
  locationId?: string;
};

/** The U4 content-item shape before the explicit format -> kind mapping. */
export type ContentPublishInput = {
  format: ContentFormat;
  caption: string;
  media: MediaRef[];
  firstComment?: string;
  locationId?: string;
};

/** C9 review item kinds. */
export type ReviewKind =
  | 'content'
  | 'listing'
  | 'dm_reply'
  | 'plan_change'
  | 'niche_change'
  | 'quality_override'
  | 'refund';

/** C9 authority actions. */
export type AuthorityAction =
  | 'publish'
  | 'sell'
  | 'reply'
  | 'refund'
  | 'quality_override'
  | 'over_cap';

export type DmReplyInput = {
  to: string;
  text: string;
};

/* -------------------------------------------------------------------------- *
 * Canonical serialization.
 * -------------------------------------------------------------------------- */

/** Sorted-key canonical media entry, keys in alphabetical order. */
export type CanonicalMediaRef = {
  altText?: string;
  mediaId: string;
  order: number;
};

/** Sorted-key canonical publish payload (keys in alphabetical order). */
export type CanonicalPublishInput = {
  caption: string;
  firstComment?: string;
  kind: PublishKind;
  locationId?: string;
  media: CanonicalMediaRef[];
};

function isContentFormat(value: unknown): value is ContentFormat {
  return value === 'single_image' || value === 'carousel' || value === 'reel';
}

function isPublishKind(value: unknown): value is PublishKind {
  return value === 'image' || value === 'carousel' || value === 'reel';
}

function mappedPublishKind(input: PublishInput | ContentPublishInput): PublishKind {
  if ('format' in input && input.format !== undefined) {
    if (!isContentFormat(input.format)) {
      throw new TypeError(`Unknown content format: ${String((input as { format: unknown }).format)}`);
    }
    return formatToPublishKind[input.format];
  }
  const rawKind = (input as { kind?: unknown }).kind;
  if (isPublishKind(rawKind)) return rawKind;
  // Defense in depth: even if a caller slips a U4 format into `kind`, never pass
  // `single_image` through to the C10 payload.
  if (isContentFormat(rawKind)) return formatToPublishKind[rawKind];
  throw new TypeError(`Unknown publish kind: ${String(rawKind)}`);
}

function presentOptional(value: string | undefined | null): string | undefined {
  return value === undefined || value === null ? undefined : value;
}

/**
 * Builds the exact C10 PublishInput payload in sorted-key insertion order:
 * `{ caption, firstComment?, kind, locationId?, media: [{ altText?, mediaId, order }] }`.
 *
 * The input is never mutated; media are copied and sorted by ascending `order`.
 * Optional fields are omitted when absent (`undefined` or `null`).
 */
export function canonicalPublishInput(
  input: PublishInput | ContentPublishInput,
): CanonicalPublishInput {
  const kind = mappedPublishKind(input);
  const sortedMedia = input.media
    .map((media) => ({ ...media }))
    .sort((left, right) => left.order - right.order)
    .map((media) => {
      // Insert keys in alphabetical order: altText?, mediaId, order.
      const entry: Record<string, unknown> = {};
      const altText = presentOptional(media.altText);
      if (altText !== undefined) entry['altText'] = altText;
      entry['mediaId'] = media.mediaId;
      entry['order'] = media.order;
      return entry as unknown as CanonicalMediaRef;
    });

  // Insert keys in alphabetical order: caption, firstComment?, kind, locationId?, media.
  const canonical: Record<string, unknown> = {};
  canonical['caption'] = input.caption;
  const firstComment = presentOptional(input.firstComment);
  if (firstComment !== undefined) canonical['firstComment'] = firstComment;
  canonical['kind'] = kind;
  const locationId = presentOptional(input.locationId);
  if (locationId !== undefined) canonical['locationId'] = locationId;
  canonical['media'] = sortedMedia;
  return canonical as unknown as CanonicalPublishInput;
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => canonicalizeValue(entry));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const child = source[key];
      if (child !== undefined) sorted[key] = canonicalizeValue(child);
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic JSON with object keys sorted at every level. Arrays keep their
 * order; `undefined` object properties are omitted; the input is never mutated.
 */
export function canonicalStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

/* -------------------------------------------------------------------------- *
 * Hash formulas.
 * -------------------------------------------------------------------------- */

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * C10 publish hash:
 * `sha256("publish:v1:" + JSON.stringify(canonicalPublishInput(input)))`.
 */
export function publishContentHash(input: PublishInput | ContentPublishInput): string {
  return sha256Hex(`publish:v1:${JSON.stringify(canonicalPublishInput(input))}`);
}

/**
 * C10 DM reply hash: `sha256("dm:v1:" + JSON.stringify({to, text}))` with the
 * literal to-then-text key order required by the contract (not sorted keys).
 * The whole response text and recipient are covered, not only a link.
 */
export function dmContentHash(input: DmReplyInput): string {
  // Contract C10 literal: JSON.stringify({ to, text }), keys in "to" then "text"
  // order (not sorted), so U5 computes the identical bytes and digest.
  return sha256Hex(`dm:v1:${JSON.stringify({ to: input.to, text: input.text })}`);
}

/**
 * C9 refund hash: `sha256("refund:" + saleId + ":" + amountMinor)`.
 * U6 recomputes and compares it before any provider call.
 */
export function refundContentHash(saleId: string, amountMinor: number): string {
  return sha256Hex(`refund:${saleId}:${amountMinor}`);
}

/**
 * Generic canonical hash for review kinds that have no dedicated formula
 * (`listing`, `plan_change`, `niche_change`, `quality_override`):
 * `sha256(kind + ":v1:" + canonicalStringify(preview))`.
 *
 * `content`, `dm_reply` and `refund` must use their dedicated formula above.
 */
export function reviewContentHash(
  kind: Exclude<ReviewKind, 'content' | 'dm_reply' | 'refund'>,
  preview: unknown,
): string {
  const raw = kind as string;
  if (raw === 'content' || raw === 'dm_reply' || raw === 'refund') {
    throw new TypeError(
      `Review kind "${raw}" has a dedicated content hash formula; use publishContentHash, dmContentHash or refundContentHash.`,
    );
  }
  return sha256Hex(`${raw}:v1:${canonicalStringify(preview)}`);
}

/* -------------------------------------------------------------------------- *
 * Fixed cross-unit compatibility vectors (v1).
 *
 * U5 and U6 tests must assert the same digest for the same payload. These
 * constants are documented here and re-asserted with hard-coded literals in
 * `tests/content/hash.test.ts`.
 * -------------------------------------------------------------------------- */

export type PublishHashVector = {
  input: ContentPublishInput;
  canonical: string;
  hash: string;
};

export const PUBLISH_HASH_VECTOR_V1: PublishHashVector = {
  input: {
    format: 'carousel',
    caption: 'Five ways to save in your first salary month. #ad',
    media: [
      { mediaId: 'media-b', order: 1, altText: 'Second slide' },
      { mediaId: 'media-a', order: 0 },
    ],
    firstComment: 'Save this for month end',
    locationId: 'loc-42',
  },
  canonical:
    '{"caption":"Five ways to save in your first salary month. #ad","firstComment":"Save this for month end","kind":"carousel","locationId":"loc-42","media":[{"mediaId":"media-a","order":0},{"altText":"Second slide","mediaId":"media-b","order":1}]}',
  hash: 'b83fa2c27dae92b165b5d38cdb2e8f644bca717525440c6389b86a574e8bf318',
};

export const PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1: PublishHashVector = {
  input: {
    format: 'single_image',
    caption: 'One page budget.',
    media: [{ mediaId: 'media-1', order: 0 }],
  },
  canonical: '{"caption":"One page budget.","kind":"image","media":[{"mediaId":"media-1","order":0}]}',
  hash: '45481d3b751fb43a4f8e931485f80f8aeac5ddf428af80690643f975b8aa6860',
};

export const DM_HASH_VECTOR_V1 = {
  input: { to: 'ig-user-1', text: 'Here is the link: /go/abc' },
  // C10 literal JSON.stringify({ to, text }) order: to then text.
  canonical: '{"to":"ig-user-1","text":"Here is the link: /go/abc"}',
  hash: '676698b04b4bdaddf5fcda81141e3d4c57d7826f85352cd72a687a73f90effbf',
} as const;

export const REFUND_HASH_VECTOR_V1 = {
  saleId: 'sale-123',
  amountMinor: 49_900,
  hash: '18838dd38bd49425b1600dfa1f64395f45ab4edda310bc6f37f62300bb6275a8',
} as const;

export const PLAN_CHANGE_HASH_VECTOR_V1 = {
  kind: 'plan_change' as const,
  preview: {
    proposed: 'Post more carousels',
    evidence: {
      decisionId: 'd-1',
      observed: 'low saves',
      expected: 'higher saves',
    },
  },
  canonical:
    '{"evidence":{"decisionId":"d-1","expected":"higher saves","observed":"low saves"},"proposed":"Post more carousels"}',
  hash: '9774e2c8f1bd96dc7fbed2c3472e80a1b1637c5063f148a6bd84c6a934f71957',
};

export const CONTRACT_HASH_VECTORS_V1 = {
  publishCarousel: PUBLISH_HASH_VECTOR_V1,
  publishSingleImage: PUBLISH_SINGLE_IMAGE_HASH_VECTOR_V1,
  dm: DM_HASH_VECTOR_V1,
  refund: REFUND_HASH_VECTOR_V1,
  planChange: PLAN_CHANGE_HASH_VECTOR_V1,
} as const;
