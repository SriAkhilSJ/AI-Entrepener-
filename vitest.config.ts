import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * The unit and integration suite.
 *
 * Node environment, a real Postgres engine (PGlite, in process), coverage on
 * with the mvp scope floor of 80% lines (org.md "Testing Posture").
 *
 * Presentational pages and the shared visual components are exercised by the
 * Playwright suite, which is why they are out of the *unit* coverage denominator:
 * a server-rendered page has no unit to run. Every module that carries logic is
 * in it, including the route handlers.
 */
export default defineConfig({
  // The unit suite renders one page's blocks to markup (`tests/face/render.test.ts`),
  // so JSX here needs a runtime; `tsconfig` keeps `preserve` for Next.
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'json-summary'],
      reportsDirectory: './coverage',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        // Server-rendered pages: no unit to run; the Playwright suite loads them.
        'src/app/**/page.tsx',
        'src/app/**/layout.tsx',
        // Client components and the edge middleware: exercised by the browser
        // suite (render, keyboard order, axe), which is where their behaviour is
        // observable. Everything that carries logic — routes, queue, rules, facts,
        // clock, auth, workspace, shared — is measured here.
        'src/app/**/*.tsx',
        'src/middleware.ts',
        'src/ui/**',
        'src/db/seed.ts',
        'src/**/*.d.ts',
      ],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 80,
        branches: 75,
      },
    },
  },
});
