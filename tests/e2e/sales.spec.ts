/**
 * The Sales screen, in a real browser (u4-shop, plan Step 12).
 *
 * The three things the plan names, in the order a person reads them:
 *
 *   1. **PAID, NOT DELIVERED is first.** The attention list is first in the DOM
 *      whether or not it has rows (performance-design §2), and the seeded order
 *      that could not be delivered is the one it shows.
 *   2. **The fix works.** One tap delivers, the row leaves the attention list,
 *      the order joins the delivered sales, and the week's total grows — because
 *      the delivery fact landed, not because the screen added anything up.
 *   3. **Click-outs are separate.** They sit under their own heading, counted as
 *      attention and never mixed into revenue.
 *
 * The screen is behind the owner's login, so every test signs in first.
 */

import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');

const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery' };

async function signIn(page: Page): Promise<void> {
  await page.goto('/signin');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/queue');
}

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

/** "Rs 299" → 299, so a total can be compared without trusting a format. */
async function weekTotal(page: Page): Promise<number> {
  const text = await page.getByTestId('week-total').innerText();
  return Number(text.replace(/[^0-9]/g, ''));
}

test.describe('the Sales screen', () => {
  test('PAID, NOT DELIVERED is the first thing on the page', async ({ page }) => {
    await signIn(page);
    await page.goto('/sales');

    await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();

    // The first section heading in the page is the attention list.
    const firstHeading = page.locator('#main h2').first();
    await expect(firstHeading).toHaveText('Paid, not delivered');

    // And it carries the order the seed left undelivered, with its one action.
    await expect(page.getByText('PAID, NOT DELIVERED', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Deliver it now' })).toHaveCount(1);
  });

  test('click-outs sit apart from sales, under their own heading', async ({ page }) => {
    await signIn(page);
    await page.goto('/sales');

    await expect(page.getByRole('heading', { name: 'Clicks, not sales' })).toBeVisible();
    await expect(page.getByText(/A click is attention, never money/)).toBeVisible();

    // The click-out table names the link, and it is not inside the sales table.
    const clicks = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Clicks, not sales' }) });
    // One row per click; the buy page's own visit may have added a second.
    await expect(clicks.getByRole('rowheader', { name: /\/go\// }).first()).toBeVisible();

    const sales = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Delivered sales' }) });
    await expect(sales.getByText(/go\//)).toHaveCount(0);
  });

  test('the one tap delivers, and the order joins the total', async ({ page }) => {
    await signIn(page);
    await page.goto('/sales');

    const sales = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Delivered sales' }) });
    const rowsBefore = await sales.getByRole('row').count();
    const before = await weekTotal(page);

    await page.getByRole('button', { name: 'Deliver it now' }).click();

    // The row says what happened, and the attention list empties.
    await expect(page.getByRole('status').filter({ hasText: 'Delivered' })).toBeVisible();
    await expect(page.getByText('Nothing is waiting. Every paid order has its file.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Deliver it now' })).toHaveCount(0);

    // The order is now in the delivered sales, and the week's total grew by its price.
    await expect(page.getByTestId('week-total')).toBeVisible();
    const after = await weekTotal(page);
    expect(after).toBe(before + 299);

    await expect(sales.getByRole('row')).toHaveCount(rowsBefore + 1);
    await expect(sales.getByText('The Friday Invoice Kit').first()).toBeVisible();
  });
});

test.describe('the Sales screen — accessibility, WCAG 2.1 AA', () => {
  test('the Sales screen is clean', async ({ page }) => {
    await signIn(page);
    await page.goto('/sales');
    await page.getByRole('heading', { level: 1, name: 'Sales' }).waitFor();
    await scan(page);
  });
});
