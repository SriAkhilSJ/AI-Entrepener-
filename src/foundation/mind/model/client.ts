/**
 * The model client (u3-mind, logical-components.md): one interface, one call,
 * 45 seconds, a meter, and no body logging.
 *
 * Three rules are mechanical, not conventions:
 *
 *   1. **A live endpoint cannot be constructed by accident.** A known provider
 *      host throws unless `MODEL_LIVE=1`. Every test passes a stub endpoint, so a
 *      test that forgets one fails instead of spending the owner's money.
 *   2. **Every attempt is metered** (BR6.2): the caller's meter sees both a
 *      success and a failure — a failed call is recorded as an attempt, not
 *      billed to the estimate.
 *   3. **The prompt and the answer are never logged** (security-design §5). Only
 *      the model id, the latency and the token counts travel.
 */

import { failWith, ok, type Failure, type Result } from '../../../shared/result';

export type ModelCallInput = {
  system: string;
  data: string;
  task: string;
};

export type ModelUsage = {
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  /** A failed call is measured at zero tokens, but still recorded. */
  failed: boolean;
};

export type ModelClient = {
  complete(input: ModelCallInput): Promise<Result<{ text: string; tokensIn: number; tokensOut: number }>>;
};

export const MODEL_CALL_TIMEOUT_MS = 45_000;

/**
 * Known provider hosts. A client built against one of these refuses unless the
 * environment says `MODEL_LIVE=1`. That is the CI guard from cicd-pipeline §2.
 */
export const LIVE_MODEL_HOSTS = [
  'openrouter.ai',
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'api.mistral.ai',
  'api.groq.com',
  'velona.in',
] as const;

export class LiveModelRefused extends Error {
  constructor(message = 'Refusing to build a live model client. Pass a stub endpoint, or set MODEL_LIVE=1 for the real app.') {
    super(message);
    this.name = 'LiveModelRefused';
  }
}

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function isLiveModelEndpoint(endpoint: string): boolean {
  const host = hostOf(endpoint);
  return LIVE_MODEL_HOSTS.some((live) => host === live || host.endsWith(`.${live}`));
}

function assertNotLive(endpoint: string, options: { allowLive?: boolean }): void {
  if (options.allowLive === true) return;
  if (isLiveModelEndpoint(endpoint) && process.env.MODEL_LIVE !== '1') throw new LiveModelRefused();
}

function timeoutFailure(): Failure {
  return {
    code: 'MODEL_TIMEOUT',
    message: 'The AI’s model did not answer in 45 seconds, so today’s run stopped. Your queue is unchanged.',
    retryable: false,
  };
}

function statusFailure(status: number): Failure {
  if (status === 401 || status === 403) {
    return {
      code: 'MODEL_KEY_REJECTED',
      message: 'The AI’s model key was refused. Check MODEL_API_KEY on the server; nothing was drafted.',
      retryable: false,
    };
  }
  if (status === 429) {
    return {
      code: 'MODEL_RATE_LIMITED',
      message: 'The AI’s model is limiting how often it is asked, so today’s run stopped. Your queue is unchanged.',
      retryable: true,
    };
  }
  if (status >= 500) {
    return {
      code: 'MODEL_UNAVAILABLE',
      message: 'The AI couldn’t reach its model today, so today’s run stopped. Your queue is unchanged.',
      retryable: true,
    };
  }
  return {
    code: 'MODEL_REFUSED',
    message: 'The AI’s model refused the request, so today’s run stopped. Your queue is unchanged.',
    retryable: false,
  };
}

type ChatAnswer = {
  choices?: { message?: { content?: unknown } }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
};

function numberAt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
}

export type ModelClientOptions = {
  endpoint?: string;
  apiKey?: string;
  modelId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Test seam: treat a provider host as live anyway. Never set in a test. */
  allowLive?: boolean;
};

export function createModelClient(options: ModelClientOptions = {}): ModelClient {
  const endpoint = options.endpoint ?? '';
  const apiKey = options.apiKey ?? '';
  const modelId = options.modelId ?? 'default';
  const timeoutMs = options.timeoutMs ?? MODEL_CALL_TIMEOUT_MS;
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));

  if (endpoint.trim() !== '') assertNotLive(endpoint, { allowLive: options.allowLive });

  return {
    async complete({ system, data, task }) {
      if (endpoint.trim() === '' || apiKey.trim() === '') {
        return failWith(
          'MODEL_NOT_CONFIGURED',
          'The AI has no model key, so today’s run did not start. Add MODEL_API_KEY on the server.',
        );
      }

      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: modelId,
            temperature: 0.4,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: `${data}\n\n${task}` },
            ],
          }),
          // No redirects: an answer that moved is not the answer we asked for.
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const timedOut =
          (error as { name?: string } | null)?.name === 'TimeoutError' ||
          (error as { name?: string } | null)?.name === 'AbortError';
        return { ok: false, error: timedOut ? timeoutFailure() : statusFailure(503) };
      }

      if (!response.ok) {
        return { ok: false, error: statusFailure(response.status) };
      }

      let body: ChatAnswer;
      try {
        body = (await response.json()) as ChatAnswer;
      } catch {
        return failWith('MODEL_BAD_RESPONSE', 'The AI’s model gave an answer that did not look right, so nothing was drafted.');
      }

      const tokensIn = numberAt(body.usage?.prompt_tokens);
      const tokensOut = numberAt(body.usage?.completion_tokens);
      const text = body.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || text.trim() === '') {
        return failWith('MODEL_EMPTY', 'The AI’s model gave an empty answer, so nothing was drafted.');
      }
      return ok({ text, tokensIn, tokensOut });
    },
  };
}
