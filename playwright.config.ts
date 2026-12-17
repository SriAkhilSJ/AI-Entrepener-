/**
 * The e2e suite: five screens, keyboard order, one accessibility scan each.
 *
 * It runs against a development server whose database is PGlite seeded on boot
 * (`DATABASE_DRIVER=pglite`, `SEED_ON_BOOT=1`), so the suite needs no service,
 * no credentials and no manual setup. One worker, because one queue is one
 * workflow and two browsers approving the same card would race.
 *
 * Two servers, because u5-face needs both states to be real:
 *
 *   - 3100, the seeded install every other spec uses;
 *   - 3101, an *empty* install (`SEED_EMPTY_INSTALL=1`): the account and the
 *     workspace and no facts, which is the only honest way to see a fresh
 *     dashboard. It gets its own `distDir` (`NEXT_DIST_DIR`) so two dev servers
 *     never write the same build directory.
 *
 * The seed refuses to run under NODE_ENV=production, which is why this uses
 * `next dev` rather than a production build; that is recorded as a deviation in
 * `code-summary.md`.
 */

import { defineConfig, devices } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 3100;
const baseURL = `http://127.0.0.1:${PORT}`;

const EMPTY_PORT = 3101;
const emptyBaseURL = `http://127.0.0.1:${EMPTY_PORT}`;

const CONSOLE_PORT = 3102;
const consoleBaseURL = `http://127.0.0.1:${CONSOLE_PORT}`;

const E2E_RUN_ID = `${process.pid}-${Date.now()}`;
const E2E_TMP_ROOT = join(tmpdir(), 'ai-founder-e2e');
mkdirSync(E2E_TMP_ROOT, { recursive: true });

/** The environment both servers share; each adds what makes its install its own. */
const SHARED_ENV = {
  DATABASE_DRIVER: 'pglite',
  SESSION_SECRET: 'e2e-session-secret-0123456789abcdef',
  TICK_SECRET: 'e2e-tick-secret-0123456789abcdef',
  NODE_ENV: 'development',
  // u2-voice: the connection screen reads a connection, and a real publish
  // would need the key and the public bucket. No live platform call is made.
  TOKEN_ENCRYPTION_KEY: 'e2e-token-encryption-key-0123456789',
  R2_PUBLIC_BASE_URL: 'https://images.e2e.test',
  // u1-foundation: the env loader refuses to boot without a data key, and the
  // dev server imports the secret store while compiling routes.
  DATA_KEY_V1: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  // Never allow the owner's local .env live flags into browser tests.
  INSTAGRAM_LIVE: '0',
  MODEL_LIVE: '0',
  RAZORPAY_LIVE: '0',
  // Each e2e run gets its own in-process database outside the cleaned test-results
  // output directory: the migrations are not idempotent, so a directory left
  // behind by a previous run fails on the second boot.
  PGLITE_DATA_DIR: join(E2E_TMP_ROOT, `pglite-e2e-${E2E_RUN_ID}`),
};

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      // Everything except the fresh-install file, which needs the second server.
      name: 'chromium',
      testIgnore: [/dashboard-empty\.spec\.ts/, /console-.*\.spec\.ts/],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'empty-install',
      testMatch: /dashboard-empty\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: emptyBaseURL },
    },
    {
      // U8 Console browser gate: isolated seeded PGlite data directory on port 3102.
      name: 'console',
      testMatch: /console-.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: consoleBaseURL },
    },
  ],
  webServer: [
    {
      command: `npm run dev -- --port ${PORT}`,
      url: `${baseURL}/api/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        ...SHARED_ENV,
        SEED_ON_BOOT: '1',
        APP_ORIGIN: baseURL,
        // Leave `.next` to the production build the timing gate serves: this
        // dev server needs its own dist directory like the other two.
        NEXT_DIST_DIR: 'coverage/.next-e2e',
        // u4-shop: the private product store is the local one for the browser
        // suite, in the same directory the unit suite uses. The seed writes the
        // product file there, so "Deliver it now" really delivers it.
        PRODUCT_STORE_DIR: 'test-results/product-store',
      },
    },
    {
      command: `npm run dev -- --port ${CONSOLE_PORT}`,
      url: `${consoleBaseURL}/api/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        ...SHARED_ENV,
        SEED_ON_BOOT: '1',
        SEED_CONSOLE_FIXTURE: '1',
        APP_ORIGIN: consoleBaseURL,
        NEXT_DIST_DIR: 'coverage/.next-e2e-console',
        PGLITE_DATA_DIR: join(E2E_TMP_ROOT, `pglite-e2e-console-${E2E_RUN_ID}`),
        PRODUCT_STORE_DIR: 'test-results/product-store-console',
      },
    },
    {
      command: `npm run dev -- --port ${EMPTY_PORT}`,
      url: `${emptyBaseURL}/api/health`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        ...SHARED_ENV,
        SEED_ON_BOOT: '1',
        // u5-face: the account and the workspace, and not one fact.
        SEED_EMPTY_INSTALL: '1',
        APP_ORIGIN: emptyBaseURL,
        NEXT_DIST_DIR: 'coverage/.next-e2e-empty',
        PGLITE_DATA_DIR: join(E2E_TMP_ROOT, `pglite-e2e-empty-${E2E_RUN_ID}`),
        PRODUCT_STORE_DIR: 'test-results/product-store-empty',
      },
    },
  ],
});
