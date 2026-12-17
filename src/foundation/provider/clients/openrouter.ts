/** One typed client for OpenRouter. */

import { createHttpProviderClient } from './http';
import type { ProviderClient } from '../types';

export type OpenRouterClientOptions = {
  baseUrl?: string;
  allowedHosts?: string[];
  fetchImpl?: typeof fetch;
  supportsHardLimit?: boolean;
  timeoutMs?: number;
};

export function createOpenRouterClient(options: OpenRouterClientOptions = {}): ProviderClient {
  return createHttpProviderClient({
    provider: 'openrouter',
    baseUrl: options.baseUrl ?? 'https://openrouter.ai/api/v1/chat/completions',
    ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    supportsHardLimit: options.supportsHardLimit ?? true,
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
}
