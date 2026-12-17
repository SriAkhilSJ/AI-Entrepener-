/** One typed client for OpenAI. */

import { createHttpProviderClient } from './http';
import type { ProviderClient } from '../types';

export type OpenAiClientOptions = {
  baseUrl?: string;
  allowedHosts?: string[];
  fetchImpl?: typeof fetch;
  supportsHardLimit?: boolean;
  timeoutMs?: number;
};

export function createOpenAiClient(options: OpenAiClientOptions = {}): ProviderClient {
  return createHttpProviderClient({
    provider: 'openai',
    baseUrl: options.baseUrl ?? 'https://api.openai.com/v1/responses',
    ...(options.allowedHosts ? { allowedHosts: options.allowedHosts } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    supportsHardLimit: options.supportsHardLimit ?? true,
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
}
