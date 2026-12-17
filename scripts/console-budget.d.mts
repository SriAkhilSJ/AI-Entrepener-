export const CONSOLE_BUDGET_LIMIT_BYTES: number;
export function sumGzippedBytes(
  files: string[],
  readFile?: (p: string) => Buffer,
  gzip?: (b: Buffer) => Buffer,
): { count: number; rawBytes: number; gzipBytes: number };
export function consoleRouteFiles(distDir: string): { routes: Record<string, string[]>; files: string[] };
export function measureConsoleBudget(
  distDir?: string,
  limitBytes?: number,
  deps?: { readFile?: (p: string) => Buffer; gzip?: (b: Buffer) => Buffer },
): {
  routes: string[];
  fileCount: number;
  rawBytes: number;
  gzipBytes: number;
  limitBytes: number;
  withinBudget: boolean;
};
