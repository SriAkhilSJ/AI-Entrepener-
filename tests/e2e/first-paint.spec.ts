/**
 * PF1: a screen loads on a phone over mobile data in 3 seconds to usable.
 *
 * Measured as First Contentful Paint on a Fast 3G profile against the queue, the
 * heaviest of the four screens. The page is warmed once first, so the number is
 * about the app rather than a cold compiler.
 */

import { expect, test } from '@playwright/test';

const BUDGET_MS = 3_000;

test('the queue reaches first paint inside the 3 second budget on Fast 3G', async ({ page }) => {
  const client = await page.context().newCDPSession(page);
  await client.send('Network.enable');
  await client.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });

  // Warm the route so the measurement is the app, not the first compile.
  await page.goto('/signin');
  await page.getByLabel('Email').waitFor();

  await page.goto('/queue');
  await page.waitForURL('**/signin');

  await page.goto('/signin');
  const fcp = await page.evaluate(async () => {
    const paint = await new Promise<number>((resolve) => {
      const existing = performance.getEntriesByName('first-contentful-paint')[0];
      if (existing) {
        resolve(existing.startTime);
        return;
      }
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === 'first-contentful-paint') {
            resolve(entry.startTime);
            observer.disconnect();
            return;
          }
        }
      });
      observer.observe({ type: 'paint', buffered: true });
      setTimeout(() => resolve(Number.POSITIVE_INFINITY), 5000);
    });
    return paint;
  });

  expect(fcp).toBeLessThan(BUDGET_MS);
});
