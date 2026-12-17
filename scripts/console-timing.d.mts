export const SHELL_P95_LIMIT_MS: number;
export const PORTFOLIO_P95_LIMIT_MS: number;
export const WARMUPS: number;
export const SAMPLES: number;
export const CONSOLE_ROUTES: string[];
export const EXAMPLE_ROUTES: string[];
export function resolveConsoleRoutes(projectId: string): string[];
export function percentile(samples: number[], p: number): number;
export function p95(samples: number[]): number;
export function evaluateTiming(
  samples: number[],
  options?: { thresholdMs?: number; strict?: boolean },
): { p95: number; thresholdMs: number; strict: boolean; pass: boolean };
export function evaluateRouteTimings(routes: Record<string, number[]>): {
  pass: boolean;
  failures: Array<{ route: string; p95: number; thresholdMs: number; strict: boolean; pass: boolean }>;
};
export function parseArgs(argv: string[]): {
  help: boolean;
  baseUrl: string;
  routes: string[];
  coldStart?: boolean;
};
