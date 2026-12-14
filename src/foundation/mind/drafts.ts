/**
 * The drafts (u3-mind): ask, parse, check, and only then queue.
 *
 * The order is the rule's order (functional-spec §2 step 6):
 *
 *   complete? → reason? → reply names its comment? → listing names format and
 *   what the buyer gets? → affiliate names who pays? → a claim has an openable
 *   source on the allowlist? → no prohibited area (C11 at the draft moment) →
 *   the limits trim the excess → C4.
 *
 * A draft that fails is **dropped and counted**, never queued. The refusal
 * sentence names the area or the claim, never the offending text (S36).
 */

import { lookup } from 'node:dns/promises';
import type { Db } from '../../db/client';
import type { Claim, EnqueueInput } from '../../shared/schemas';
import { failWith, ok, type Result } from '../../shared/result';
import { check } from '../rules/check';
import { enqueue } from '../queue/decide';
import type { DraftClaim, ModelDraft } from './model/shapes';

export const LIMITS = { posts: 3, replies: 5, listings: 1 } as const;

/**
 * The price ladder (u3-mind, S32). A listing's price is **code**, not the model:
 * the model names the product kind and the rung follows. Four kinds, four rungs,
 * no two alike, so the mapping is testable and a model cannot steer a price.
 *
 * These are proposals an owner approves or edits, not commitments.
 */
export const PRICE_LADDER_PAISE = {
  pdf_guide: 9_900,
  ebook: 19_900,
  prompt_pack: 29_900,
  course: 49_900,
} as const;

export type ListingFormat = keyof typeof PRICE_LADDER_PAISE;

export function priceForFormat(format: ListingFormat): number {
  return PRICE_LADDER_PAISE[format];
}

/** One run's estimated spend, used by the daily-cap check (BR6.1). */
export const ESTIMATE_TOKENS_PER_RUN = 2_000;

export const SOURCE_TIMEOUT_MS = 5_000;

/** Words the owner reads. One per drop, written once, quoted in tests. */
export const DRAFT_SENTENCES = {
  excess: 'The AI produced more than it is allowed to; the extra was dropped.',
  noCaption: 'I dropped a draft with no caption.',
  noHashtags: 'I dropped a draft with no hashtags.',
  noImageBrief: 'I dropped a draft with no image brief.',
  noReason: 'I dropped a draft that did not say why it exists.',
  noComment: 'I dropped a reply that did not name the comment it answers.',
  listingIncomplete: 'I dropped a listing that did not name its format and what the buyer receives.',
  payerMissing: 'I dropped an affiliate item that did not name who pays.',
  unsafeLink: 'I dropped an affiliate item whose link is not a safe https address.',
  missingSource: 'I dropped a claim because I couldn’t find a source I could open.',
  renderFailed: 'I dropped a post because its image could not be made.',
  queueFull: 'The queue is full, so the rest of today’s drafts wait for tomorrow.',
} as const;

/** The configured allowlist, or the three publishers the team started with. */
export const DEFAULT_SOURCE_ALLOWLIST = ['economictimes.indiatimes.com', 'thehindu.com', 'rbi.org.in'] as const;

export function parseAllowlist(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return [...DEFAULT_SOURCE_ALLOWLIST];
  return raw
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host !== '');
}

export function isAllowedHost(host: string, allowlist: readonly string[]): boolean {
  const target = host.toLowerCase();
  return allowlist.some((allowed) => target === allowed.toLowerCase() || target.endsWith(`.${allowed.toLowerCase()}`));
}

const PRIVATE_PATTERNS = [
  /^localhost$/,
  /\.localhost$/,
  /\.local$/,
  /\.internal$/,
  /^127\./,
  /^0\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^\[?::1\]?$/,
  /^\[?fc[0-9a-f]{2}:/,
  /^\[?fd[0-9a-f]{2}:/,
  /^\[?fe80:/,
];

export function isPrivateHost(host: string): boolean {
  const target = host.toLowerCase().replace(/^\[|\]$/g, '');
  return PRIVATE_PATTERNS.some((pattern) => pattern.test(target));
}

/** The three pieces a checkable source needs: a publisher, https, an allowlisted host. */
export type ValidatedSource = { link: URL };export function validateSourceUrl(rawLink: string, allowlist: readonly string[]): Result<ValidatedSource> {
  let url: URL;
  try {
    url = new URL(rawLink);
  } catch {
    return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
  }
  if (url.protocol !== 'https:') return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
  if (url.username !== '' || url.password !== '') return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
  if (url.port !== '' && url.port !== '443') return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
  if (isPrivateHost(url.hostname)) return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
  if (!isAllowedHost(url.hostname, allowlist)) return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
  return ok({ link: url });
}

export type SourceCheckOptions = {
  allowlist: readonly string[];
  fetchImpl?: typeof fetch;
  /** Test seam: a recorded DNS answer. Default is the real resolver. */
  resolveHost?: (host: string) => Promise<string>;
  timeoutMs?: number;
};

/**
 * The source rule, end to end (security-design §3): https → allowlisted host →
 * resolve, refuse a private address → no redirects → a 2xx GET within 5 s.
 * Anything else is "no source", and the claim's draft is dropped.
 */
export function createSourceChecker(options: SourceCheckOptions) {
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const resolveHost = options.resolveHost ?? (async (host: string) => (await lookup(host)).address);
  const timeoutMs = options.timeoutMs ?? SOURCE_TIMEOUT_MS;

  return async function checkSource(claim: DraftClaim): Promise<Result<{ sourceRef: string }>> {
    if (claim.publisher.trim() === '') return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);

    const valid = validateSourceUrl(claim.link, options.allowlist);
    if (!valid.ok) return valid;

    try {
      const address = await resolveHost(valid.value.link.hostname);
      if (isPrivateHost(address)) return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
    } catch {
      return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
    }

    let response: Response;
    try {
      response = await fetchImpl(valid.value.link.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
    }

    // A redirect is not the page the model named, so it is not a source (S37).
    if (response.status >= 300 && response.status < 400) {
      return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
    }
    if (response.status < 200 || response.status >= 300) {
      return failWith('MISSING_SOURCE', DRAFT_SENTENCES.missingSource);
    }

    return ok({ sourceRef: `${claim.publisher.trim()} — ${valid.value.link.toString()}` });
  };
}

export type DropReason = { code: string; sentence: string };

function firstWords(text: string, count = 6): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  return words.slice(0, count).join(' ');
}

/**
 * An affiliate link is text the model wrote (S32). It is never fetched — u3 has
 * no code that opens a link — but it *is* shown to the owner on the card and will
 * be tapped by readers, so it must at least be an https address with no
 * credentials and no odd port. A malformed or `http://` link drops the draft.
 */
export function isSafeAffiliateUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.hostname === '') return false;
  if (url.username !== '' || url.password !== '') return false;
  if (url.port !== '' && url.port !== '443') return false;
  return true;
}

/** The completeness rules, in the spec's order (BR2.1–BR2.4). */
export function completenessFailure(
  draft: ModelDraft,
  commentIds: readonly string[],
): DropReason | null {
  if (draft.reason.trim() === '') return { code: 'NO_REASON', sentence: DRAFT_SENTENCES.noReason };

  switch (draft.kind) {
    case 'post':
      if (draft.caption.trim() === '') return { code: 'NO_CAPTION', sentence: DRAFT_SENTENCES.noCaption };
      if (draft.hashtags.length === 0) return { code: 'NO_HASHTAGS', sentence: DRAFT_SENTENCES.noHashtags };
      if (draft.imageBrief.trim() === '') return { code: 'NO_IMAGE_BRIEF', sentence: DRAFT_SENTENCES.noImageBrief };
      return null;
    case 'reply':
      if (draft.body.trim() === '') return { code: 'NO_CAPTION', sentence: DRAFT_SENTENCES.noCaption };
      if (draft.commentId.trim() === '' || !commentIds.includes(draft.commentId)) {
        return { code: 'NO_COMMENT', sentence: DRAFT_SENTENCES.noComment };
      }
      return null;
    case 'listing':
      if (
        draft.caption.trim() === '' ||
        draft.body.trim() === '' ||
        draft.title.trim() === '' ||
        draft.brief.trim() === ''
      ) {
        return { code: 'LISTING_INCOMPLETE', sentence: DRAFT_SENTENCES.listingIncomplete };
      }
      return null;
    case 'link':
      if (draft.body.trim() === '') return { code: 'PAYER_MISSING', sentence: DRAFT_SENTENCES.payerMissing };
      if (draft.payer.trim() === '') return { code: 'PAYER_MISSING', sentence: DRAFT_SENTENCES.payerMissing };
      // The price is code's, but the url is the model's, so it gets the stricter rule.
      if (!isSafeAffiliateUrl(draft.url)) return { code: 'UNSAFE_LINK', sentence: DRAFT_SENTENCES.unsafeLink };
      return null;
    default:
      return { code: 'UNKNOWN_KIND', sentence: DRAFT_SENTENCES.noReason };
  }
}

export function draftTextOf(draft: ModelDraft): string {
  return draft.kind === 'post' || draft.kind === 'listing' ? draft.caption : draft.body;
}

export type DraftContext = {
  db: Db;
  now: Date;
  commentIds: readonly string[];
  checkSource: (claim: DraftClaim) => Promise<Result<{ sourceRef: string }>>;
};

export type CheckedDraft = { draft: ModelDraft; enqueue: EnqueueInput; claims: Claim[] };

/**
 * One draft through every check. Returns either the C4 input it would queue, or
 * one plain sentence saying why it was dropped. Nothing is written until C4.
 */
export async function checkDraft(
  draft: ModelDraft,
  context: DraftContext,
): Promise<Result<CheckedDraft, DropReason>> {
  const incomplete = completenessFailure(draft, context.commentIds);
  if (incomplete) return { ok: false, error: incomplete };

  const claims: Claim[] = [];
  for (const claim of draft.claims) {
    const checked = await context.checkSource(claim);
    if (!checked.ok) {
      return {
        ok: false,
        error: {
          code: 'MISSING_SOURCE',
          sentence: `${DRAFT_SENTENCES.missingSource} The claim was: “${firstWords(claim.text)}…”`,
        },
      };
    }
    claims.push({ text: claim.text, sourceRef: checked.value.sourceRef });
  }

  // The draft moment of C11. A rule-engine error counts as refused (BR3.1).
  const verdict = await check(
    context.db,
    { text: draftTextOf(draft), claims, moment: 'draft', subjectRef: 'draft' },
    { now: () => context.now },
  );
  if (!verdict.ok) {
    const prohibited = verdict.rule === 'R1' || verdict.rule === 'R2' || verdict.rule === 'R3' || verdict.rule === 'R4' || verdict.rule === 'R5';
    return {
      ok: false,
      error: {
        code: prohibited ? 'PROHIBITED' : verdict.rule === 'ENGINE' ? 'PROHIBITED' : 'MISSING_SOURCE',
        sentence: verdict.plainReason,
      },
    };
  }

  return { ok: true, value: { draft, enqueue: toEnqueueInput(draft, claims), claims } };
}

export type AngleBasis =
  | { kind: 'playbook'; playbookEntryId: string }
  | { kind: 'new' };

/** The C4 payload: the one place a model draft becomes a queue item shape. */
export function toEnqueueInput(draft: ModelDraft, claims: Claim[]): EnqueueInput {
  const common = {
    reason: draft.reason,
    claims,
  };

  switch (draft.kind) {
    case 'post':
      return {
        kind: 'post',
        body: draft.caption,
        hashtags: draft.hashtags,
        ...common,
      };
    case 'reply':
      return {
        kind: 'reply',
        body: draft.body,
        hashtags: draft.hashtags,
        commentRef: draft.commentId,
        ...common,
      };
    case 'listing':
      return {
        kind: 'listing',
        body: draft.body,
        hashtags: [],
        listing: {
          format: draft.format,
          title: draft.title,
          // The rung comes from the product kind, never from the model (S32).
          price: priceForFormat(draft.format),
          brief: draft.brief,
          body: draft.body,
          caption: draft.caption,
        },
        ...common,
      };
    case 'link':
      return {
        kind: 'link',
        body: draft.body,
        link: { url: draft.url, platform: draft.payer },
        ...common,
      };
  }
}

/**
 * The limits (BR1.1): the first drafts in the model's own order are kept, the
 * rest dropped. `excess` is what the run reports as a defect.
 */
export function trimToLimits(drafts: readonly ModelDraft[]): { kept: ModelDraft[]; excess: number } {
  const counts = { post: 0, reply: 0, listing: 0, link: 0 };
  const kept: ModelDraft[] = [];
  let excess = 0;
  for (const draft of drafts) {
    const limit =
      draft.kind === 'post' ? LIMITS.posts : draft.kind === 'reply' ? LIMITS.replies : draft.kind === 'listing' ? LIMITS.listings : Number.POSITIVE_INFINITY;
    if (counts[draft.kind] < limit) {
      counts[draft.kind] += 1;
      kept.push(draft);
    } else {
      excess += 1;
    }
  }
  return { kept, excess };
}

export type QueuedDraft = {
  queueItemId: string;
  kind: ModelDraft['kind'];
  reason: string;
};

export type QueueDraftDeps = {
  db: Db;
  now: Date;
  basis: AngleBasis;
  /** Renders the item's image and stores it; `null` means the render failed. */
  renderFor: (draft: ModelDraft) => Promise<Result<{ imageRef: string }>>;
};

export type QueueDraftOutcome =
  | { queued: QueuedDraft }
  | { dropped: DropReason };

/**
 * Queue one checked draft, one item at a time (C4). A refusal from `enqueue` is
 * a drop: the queue's own checks (the ceiling, a duplicate body, C11) are the
 * queue's to make, and this unit counts what it could not hand over.
 */
export async function queueDraft(
  checked: CheckedDraft,
  deps: QueueDraftDeps,
): Promise<QueueDraftOutcome> {
  const input: EnqueueInput = { ...checked.enqueue };
  const needsImage = checked.draft.kind === 'post' || checked.draft.kind === 'listing';

  if (needsImage) {
    const image = await deps.renderFor(checked.draft);
    if (!image.ok) {
      return { dropped: { code: 'RENDER_FAILED', sentence: DRAFT_SENTENCES.renderFailed } };
    }
    input.imageRef = image.value.imageRef;
    if (input.listing) input.listing = { ...input.listing, imageRef: image.value.imageRef };
  }

  if (deps.basis.kind === 'playbook') {
    input.playbookEntryId = deps.basis.playbookEntryId;
  } else {
    input.testingNew = true;
  }

  const queued = await enqueue(deps.db, input, deps.now);
  if (!queued.ok) {
    const error = queued.error as { refused?: true; plainReason?: string; message: string; code: string };
    if (error.code === 'QUEUE_FULL') {
      return { dropped: { code: 'QUEUE_FULL', sentence: DRAFT_SENTENCES.queueFull } };
    }
    return {
      dropped: {
        code: error.refused === true ? 'REFUSED' : 'ENQUEUE_FAILED',
        sentence: error.plainReason ?? error.message,
      },
    };
  }

  return {
    queued: {
      queueItemId: queued.value.queueItemId,
      kind: checked.draft.kind,
      reason: checked.draft.reason,
    },
  };
}
