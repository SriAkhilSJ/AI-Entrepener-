/**
 * The shared HTTP provider client (NFR7.1, NFR7.2, NFR7.6).
 *
 * - The key is put only in the `Authorization` header; it is never in the URL,
 *   the JSON body, an error, or a log line.
 * - Outbound hosts are checked against an allowlist; a redirect (including
 *   `302` to a metadata address or a public redirector) to any other host is
 *   refused with `PROVIDER_HOST_NOT_ALLOWED`.
 * - Provider failures are typed; the raw response body is discarded and never
 *   copied into an error.
 */

import { capabilityTimeoutMs } from '../capability';
import type { Capability } from '../../db/u2-schema';
import {
  ProviderError,
  type ProviderCallContext,
  type ProviderCallRequest,
  type ProviderCallResult,
  type ProviderClient,
  type ProviderUsage,
} from '../types';

export type HttpProviderClientConfig = {
  provider: string;
  baseUrl: string;
  allowedHosts?: string[];
  fetchImpl?: typeof fetch;
  supportsHardLimit?: boolean;
  timeoutMs?: number;
};

function safeProviderCode(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  return /^[A-Z0-9_]{1,48}$/.test(raw) ? raw : undefined;
}

function parseErrorCode(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object') {
      const body = parsed as Record<string, unknown>;
      const nested = body['error'];
      if (nested && typeof nested === 'object') {
        return safeProviderCode((nested as Record<string, unknown>)['code']);
      }
      return safeProviderCode(body['code']);
    }
  } catch {
    // Raw body discarded.
  }
  return undefined;
}

export function createHttpProviderClient(config: HttpProviderClientConfig): ProviderClient {
  let base: URL;
  try {
    base = new URL(config.baseUrl);
  } catch {
    throw new ProviderError({
      code: 'PROVIDER_HOST_NOT_ALLOWED',
      message: `Provider ${config.provider} has an invalid base URL.`,
      retryable: false,
      provider: config.provider,
    });
  }
  const allowedHosts = new Set(config.allowedHosts ?? [base.host]);
  if (base.protocol !== 'https:' || !allowedHosts.has(base.host)) {
    throw new ProviderError({
      code: 'PROVIDER_HOST_NOT_ALLOWED',
      message: `Provider ${config.provider} base URL is not on its configured host allowlist.`,
      retryable: false,
      provider: config.provider,
    });
  }

  const fetchImpl = config.fetchImpl ?? fetch;
  const supportsHardLimit = config.supportsHardLimit ?? true;

  function ensureAllowed(url: URL): void {
    if (url.protocol !== 'https:' || !allowedHosts.has(url.host)) {
      throw new ProviderError({
        code: 'PROVIDER_HOST_NOT_ALLOWED',
        message: `Provider ${config.provider} is not allowed to reach ${url.host}.`,
        retryable: false,
        provider: config.provider,
        preSend: true,
      });
    }
  }

  return {
    provider: config.provider,
    supportsHardLimit,

    async call(request: ProviderCallRequest, context: ProviderCallContext): Promise<ProviderCallResult> {
      if (typeof context.apiKey !== 'string' || context.apiKey === '') {
        throw new ProviderError({
          code: 'PROVIDER_REJECTED',
          message: `Provider ${config.provider} has no key.`,
          retryable: false,
          provider: config.provider,
          preSend: true,
        });
      }

      const timeoutMs =
        context.timeoutMs ??
        config.timeoutMs ??
        capabilityTimeoutMs(request.capability as Capability);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      timer.unref?.();

      const headers: Record<string, string> = {
        Authorization: `Bearer ${context.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      const body = JSON.stringify({
        model: request.model,
        capability: request.capability,
        operationRef: request.operationRef,
        input: request.input,
        hardLimit: request.hardLimit,
      });

      try {
        let currentUrl = base;
        ensureAllowed(currentUrl);
        let response: Response | undefined;
        for (let redirects = 0; redirects <= 3; redirects += 1) {
          response = await fetchImpl(currentUrl.toString(), {
            method: 'POST',
            headers,
            body,
            redirect: 'manual',
            signal: controller.signal,
          });
          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location');
            if (!location) {
              throw new ProviderError({
                code: 'PROVIDER_REJECTED',
                message: `Provider ${config.provider} returned a redirect with no location.`,
                retryable: false,
                provider: config.provider,
                preSend: true,
              });
            }
            let next: URL;
            try {
              next = new URL(location, currentUrl);
            } catch {
              throw new ProviderError({
                code: 'PROVIDER_HOST_NOT_ALLOWED',
                message: `Provider ${config.provider} returned an unusable redirect.`,
                retryable: false,
                provider: config.provider,
                preSend: true,
              });
            }
            ensureAllowed(next);
            currentUrl = next;
            continue;
          }
          break;
        }
        if (!response) {
          throw new ProviderError({
            code: 'PROVIDER_UNAVAILABLE',
            message: `Provider ${config.provider} did not answer.`,
            retryable: true,
            provider: config.provider,
          });
        }
        if (response.status >= 300 && response.status < 400) {
          throw new ProviderError({
            code: 'PROVIDER_REJECTED',
            message: `Provider ${config.provider} redirect limit exceeded.`,
            retryable: false,
            provider: config.provider,
            preSend: true,
          });
        }

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          const providerCode = parseErrorCode(text);
          const retryable = response.status === 429 || response.status >= 500;
          throw new ProviderError({
            code: retryable ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_REJECTED',
            message: retryable
              ? `Provider ${config.provider} is temporarily unavailable.`
              : `Provider ${config.provider} refused the request.`,
            retryable,
            provider: config.provider,
            providerCode,
            preSend: false,
          });
        }

        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          throw new ProviderError({
            code: 'COST_UNREADABLE',
            message: `Provider ${config.provider} returned an unreadable body.`,
            retryable: false,
            provider: config.provider,
          });
        }
        if (payload === null || typeof payload !== 'object') {
          throw new ProviderError({
            code: 'COST_UNREADABLE',
            message: `Provider ${config.provider} returned no readable cost.`,
            retryable: false,
            provider: config.provider,
          });
        }
        const record = payload as Record<string, unknown>;
        const costRaw = record['costActualMinor'];
        if (
          typeof costRaw !== 'number' ||
          !Number.isFinite(costRaw) ||
          !Number.isInteger(costRaw) ||
          costRaw < 0
        ) {
          throw new ProviderError({
            code: 'COST_UNREADABLE',
            message: `Provider ${config.provider} returned no readable cost.`,
            retryable: false,
            provider: config.provider,
          });
        }
        const usageRaw = record['usage'];
        const usage =
          usageRaw !== null && typeof usageRaw === 'object'
            ? (usageRaw as ProviderUsage)
            : {};
        const output = 'output' in record ? record['output'] : null;
        const model =
          typeof record['model'] === 'string' && record['model'].trim() !== ''
            ? record['model']
            : request.model;
        const providerRef =
          typeof record['providerRef'] === 'string' ? record['providerRef'] : undefined;

        return {
          provider: config.provider,
          model,
          output,
          costActualMinor: costRaw,
          usage,
          ...(providerRef === undefined ? {} : { providerRef }),
        };
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        throw new ProviderError({
          code: 'PROVIDER_UNAVAILABLE',
          message: `Provider ${config.provider} could not be reached.`,
          retryable: true,
          provider: config.provider,
          preSend: false,
        });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
