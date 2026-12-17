import { plainError } from './errors';
import type { SectionResult } from './types';

export async function safeSection<T>(
  failedSection: string,
  work: () => Promise<T> | T,
): Promise<SectionResult<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    return {
      ok: false,
      failedSection,
      message: plainError(error),
      retained: true,
      lastUpdated: new Date().toISOString(),
    };
  }
}

export function dataOr<T>(result: SectionResult<T>, fallback: T): T {
  return result.ok ? result.data : fallback;
}
