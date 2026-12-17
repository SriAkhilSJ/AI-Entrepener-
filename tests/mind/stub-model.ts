/**
 * The recorded model (u3-mind, plan Step 2).
 *
 * No test ever builds a live client, and no test spends money. A script is one
 * answered call: the answer text, the token counts the meter will see, or a
 * failure. Every call is recorded, so "the model was never called" is an
 * assertion about real data rather than a hope about a mock.
 *
 * `blockingModel` is the one that can be mid-flight: it is how "two ticks overlap"
 * is observed rather than described.
 */

import type { ModelCallInput, ModelClient } from '../../src/foundation/mind/model/client';
import { ok, type Failure } from '../../src/shared/result';

export type ModelAnswer = {
  text: string;
  tokensIn: number;
  tokensOut: number;
};

export type StubModel = ModelClient & {
  /** Every prompt the run built, in order. */
  calls: ModelCallInput[];
};

const DEFAULT_USAGE = { tokensIn: 900, tokensOut: 300 };

function recorded(answer: ModelAnswer | Failure): StubModel {
  const calls: ModelCallInput[] = [];
  return {
    calls,
    async complete(input) {
      calls.push(input);
      if ('code' in answer) return { ok: false, error: answer };
      return ok({ text: answer.text, tokensIn: answer.tokensIn, tokensOut: answer.tokensOut });
    },
  };
}

/** A model that answers once with `text`, and reports `usage`. */
export function stubModel(text: string, usage: { tokensIn?: number; tokensOut?: number } = {}): StubModel {
  return recorded({
    text,
    tokensIn: usage.tokensIn ?? DEFAULT_USAGE.tokensIn,
    tokensOut: usage.tokensOut ?? DEFAULT_USAGE.tokensOut,
  });
}

/** A model that answers with a `Failure`: a timeout, a refused key, an outage. */
export function failingModel(failure: Failure): StubModel {
  return recorded(failure);
}

/** The three failures the run has to tell apart. */
export const MODEL_FAILURES = {
  timeout: (): Failure => ({
    code: 'MODEL_TIMEOUT',
    message: 'The AI’s model did not answer in 45 seconds, so today’s run stopped. Your queue is unchanged.',
    retryable: false,
  }),
  keyRejected: (): Failure => ({
    code: 'MODEL_KEY_REJECTED',
    message: 'The AI’s model key was refused. Check MODEL_API_KEY on the server; nothing was drafted.',
    retryable: false,
  }),
  notConfigured: (): Failure => ({
    code: 'MODEL_NOT_CONFIGURED',
    message: 'The AI has no model key, so today’s run did not start. Add MODEL_API_KEY on the server.',
    retryable: false,
  }),
} as const;

/** A model whose call stays open until `release()` — one run, held mid-flight. */
export function blockingModel(text: string): StubModel & { release: () => void; started: Promise<void> } {
  const calls: ModelCallInput[] = [];
  let release = (): void => {};
  let announce = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    announce = resolve;
  });

  return {
    calls,
    release: () => release(),
    started,
    async complete(input) {
      calls.push(input);
      announce();
      await gate;
      return ok({ text, tokensIn: 900, tokensOut: 300 });
    },
  };
}

/* -------------------------------------------------------------------------- *
 * Answers. The shapes are exactly `model/shapes.ts`'s, written as JSON text —
 * because text is all a model ever returns.
 * -------------------------------------------------------------------------- */

export function answerWith(drafts: unknown[], note?: string): string {
  return JSON.stringify(note === undefined ? { drafts } : { note, drafts });
}

export const MALFORMED = 'I would love to help! Here are three ideas: …';
export const EMPTY_ANSWER = JSON.stringify({ note: 'nothing worth saying today', drafts: [] });

/** A post with everything BR2.1 asks for. No digits: R6 only bites on a number. */
export function aPost(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'post',
    caption: 'Three invoices, one hour. Here is the routine I use every Friday.',
    hashtags: ['#freelance', '#invoices'],
    imageBrief: 'THREE INVOICES ONE HOUR',
    reason: 'Friday invoicing performs best for this account.',
    claims: [],
    ...overrides,
  };
}

/** A reply that names its comment. */
export function aReply(commentId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'reply',
    body: 'Start with the outcome you deliver, then price the hours it takes.',
    hashtags: [],
    commentId,
    reason: 'A direct question from a follower who engages often.',
    claims: [],
    ...overrides,
  };
}

/** A listing with a format, a price and what the buyer receives. */
export function aListing(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'listing',
    caption: 'The invoice kit I use every Friday. Link in bio.',
    body: 'Three invoice templates plus the Friday routine, written out.',
    format: 'prompt_pack',
    title: 'The Friday Invoice Kit',
    price: 9900,
    brief: 'Templates and the routine for freelancers who hate invoicing.',
    imageBrief: 'THE FRIDAY INVOICE KIT',
    reason: 'Sells the thing the account already talks about.',
    claims: [],
    ...overrides,
  };
}

/** An affiliate item that names who pays. */
export function aLink(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'link',
    body: 'The accounting app I actually open every week.',
    url: 'https://example.org/accounting',
    payer: 'amazon',
    reason: 'An affiliate link that matches this week’s topic.',
    claims: [],
    ...overrides,
  };
}

/** A claim on an allowlisted publisher, with the link the checker will fetch. */
export function aClaim(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    text: 'Indian freelancers lose eleven hours a month to invoices',
    publisher: 'The Hindu',
    link: 'https://www.thehindu.com/business/invoicing',
    ...overrides,
  };
}

/** The most-used failure: a model that answered with `text`. */
export const withAnswer = stubModel;

export const NOT_CONFIGURED = (): StubModel => failingModel(MODEL_FAILURES.notConfigured());
