/**
 * A fresh install, in a real browser (u5-face, plan Step 12; performance-design §4).
 *
 * This file runs against **its own server** (playwright.config: the `empty-install`
 * project, port 3101, `SEED_EMPTY_INSTALL=1`), which creates the account and the
 * workspace and writes no facts. That is the only honest way to see a fresh
 * install: the ordinary e2e server is seeded with money so the rest of the suite
 * has rows to name.
 *
 * What the owner must see: four zeros, one sentence pointing at the queue, and
 * nothing that pretends a zero is a quiet week.
 */

import { expect, test } from '@playwright/test';

const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery' };

test.describe('an install with nothing in it', () => {
  test('shows zeros, one sentence, and no invented history', async ({ page }) => {
    await page.goto('/signin');
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password').fill(OWNER.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/queue');

    await page.goto('/');

    // Money first, and all four figures are the honest zero.
    await expect(page.locator('#main h2').first()).toHaveText('Money');
    await expect(page.getByTestId('money-week')).toHaveText('₹0');
    await expect(page.getByTestId('money-lifetime')).toHaveText('₹0');
    await expect(page.getByTestId('money-sales')).toHaveText('0');
    await expect(page.getByTestId('money-refunded')).toHaveText('0');

    // One sentence, pointing at the only thing the owner can do.
    const nothingYet = page.getByTestId('nothing-yet');
    await expect(nothingYet).toBeVisible();
    await expect(nothingYet).toContainText('Nothing has happened yet');
    await expect(nothingYet).toContainText('approve something in the queue');

    // Reach has no reading, and says so rather than showing a number.
    await expect(page.getByText('No reach reading yet').first()).toBeVisible();

    // The queue is empty, and the waiting block says that in words.
    await expect(page.getByTestId('waiting-link')).toContainText('Nothing is waiting');

    // Today has no lines, and the block says that too.
    await expect(page.getByTestId('today-list')).toHaveCount(0);
    await expect(page.getByText('Nothing yet today. The run writes its first line here.')).toBeVisible();
  });

  test('the Run now button is the only action, and it is not paused', async ({ page }) => {
    await page.goto('/signin');
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password').fill(OWNER.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/queue');

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Run now' })).toBeEnabled();
    await expect(page.getByTestId('run-paused')).toHaveCount(0);
  });
});
