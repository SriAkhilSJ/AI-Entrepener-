/**
 * The buyer's page, in a real browser (u4-shop, plan Step 12).
 *
 * Three things the plan asks for, and one it implies:
 *
 *   - the product renders with its price **as text** (a number, not an image and
 *     not a value a screen reader has to guess);
 *   - there is **one** pay action;
 *   - the page is clean at WCAG 2.1 AA (frontend-components: "the pay action is a
 *     real button, the price is text, and every failure is a sentence");
 *   - a token that is not a product says so plainly rather than crashing.
 *
 * The server under test is the same development build the other screen specs use:
 * PGlite seeded on boot, so the product, its buy token and its price are the
 * seed's and need no fixture step (see `playwright.config.ts`).
 */

import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');

/** `SEED.shop.buyToken` — the ready product's buy token, fixed by the seed. */
const BUY_TOKEN = 'c2VlZC1idXktdG9rZW4tMDE';
const BUY_PATH = `/buy/${BUY_TOKEN}`;

async function scan(page: Page): Promise<void> {
  await page.addScriptTag({ path: AXE_PATH });
  const violations = await page.evaluate(async () => {
    const axe = (
      window as unknown as {
        axe: {
          run: (
            context: Document,
            options: unknown,
          ) => Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[] }>;
        };
      }
    ).axe;
    const result = await axe.run(document, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.length,
    }));
  });
  expect(violations, `axe violations: ${JSON.stringify(violations)}`).toEqual([]);
}

test.describe('the buy page', () => {
  test('shows the product, the price as text, and one pay action', async ({ page }) => {
    await page.goto(BUY_PATH);

    await expect(page.getByRole('heading', { level: 1, name: 'The Friday Invoice Kit' })).toBeVisible();

    // The price is text an owner and a screen reader both read.
    const price = page.getByTestId('price');
    await expect(price).toBeVisible();
    await expect(price).toHaveText(/Rs\s?299/);

    // Exactly one way to pay, and it is a real button.
    const pay = page.getByRole('button', { name: /^Pay Rs/ });
    await expect(pay).toHaveCount(1);
    await expect(pay).toBeEnabled();

    // The format and the promise are on the page, not in an image.
    await expect(page.getByText('Prompt pack')).toBeVisible();
    await expect(page.getByText(/Delivered instantly/)).toBeVisible();
  });

  test('the price is a number in the document, not a picture of one', async ({ page }) => {
    await page.goto(BUY_PATH);
    const text = await page.getByTestId('price').innerText();
    expect(text.replace(/\s/g, '')).toBe('Rs299');
    // Nothing on the buyer's page loads an image at all.
    const images = await page.locator('img').count();
    expect(images).toBe(0);
  });

  test('a token that is not a product says so in one sentence', async ({ page }) => {
    await page.goto('/buy/not-a-token');
    await expect(page.getByRole('heading', { level: 1, name: 'That product' })).toBeVisible();
    await expect(page.getByText(/isn’t on sale right now/)).toBeVisible();
  });

  test('the address a post carries opens the buy page', async ({ page }) => {
    await page.goto(`/go/${BUY_TOKEN}`);
    await page.waitForURL(`**${BUY_PATH}`);
    await expect(page.getByRole('heading', { level: 1, name: 'The Friday Invoice Kit' })).toBeVisible();
  });
});

test.describe('the buy page — accessibility, WCAG 2.1 AA', () => {
  test('the buy page is clean', async ({ page }) => {
    await page.goto(BUY_PATH);
    await page.getByRole('heading', { level: 1 }).waitFor();
    await scan(page);
  });
});
