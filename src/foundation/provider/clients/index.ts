/** Client registry: known providers get their typed client, configured endpoints get a generic one. */

import { createOpenAiClient } from './openai';
import { createOpenRouterClient } from './openrouter';
import { createHttpProviderClient } from './http';
import type { ProviderClient } from '../types';
import type { ProviderConfigEntry } from '../types';

export type ClientFactoryOptions = {
  fetchImpl?: typeof fetch;
  allowedHosts?: string[];
};

export function clientForConfigEntry(
  entry: ProviderConfigEntry,
  options: ClientFactoryOptions = {},
): ProviderClient {
  if (entry.provider === 'openrouter') {
    return createOpenRouterClient({
      ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
      supportsHardLimit: entry.supportsHardLimit,
    });
  }
  if (entry.provider === 'openai') {
    return createOpenAiClient({
      ...(entry.baseUrl ? { baseUrl: entry.baseUrl } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
      supportsHardLimit: entry.supportsHardLimit,
    });
  }
  if (entry.baseUrl) {
    return createHttpProviderClient({
      provider: entry.provider,
      baseUrl: entry.baseUrl,
      ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      supportsHardLimit: entry.supportsHardLimit,
    });
  }
  return {
    provider: entry.provider,
    supportsHardLimit: entry.supportsHardLimit,
    async call() {
      const { ProviderError } = await import('../types');
      throw new ProviderError({
        code: 'PROVIDER_UNAVAILABLE',
        message: `No client is registered for provider ${entry.provider}.`,
        retryable: false,
        provider: entry.provider,
        preSend: true,
      });
    },
  };
}

export { createHttpProviderClient, createOpenAiClient, createOpenRouterClient };
