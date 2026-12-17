/**
 * The Weekly read, in a real browser (u3-mind, plan Step 12).
 *
 * Sales are the first heading on the page and the bottleneck follows, because the
 * design says the reading starts with money. The one action — proposing a revert
 * for a losing change — is reachable by keyboard, and the whole page is scanned
 * once at WCAG 2.1 AA.
 *
 * The server under test is a development build with PGlite seeded on boot; the
 * seed carries one reading and one measured change, so this page has something
 * real to render.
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
    const axe = (window as unknown as {
      axe: { run: (context: Document, options: unknown) => Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[] }> };
    }).axe;
    const result = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.length,
    }));
  });
  expect(violations, `axe violations: ${JSON.stringify(violations)}`).toEqual([]);
}

test.describe('the Weekly read', () => {
  test('renders sales first, then the one weakest step', async ({ page }) => {
    await signIn(page);
    await page.goto('/weekly');

    await expect(page.getByRole('heading', { level: 1, name: 'The Weekly read' })).toBeVisible();

    // Document order, not visual order: the headings' own sequence is the reading.
    // The label class uppercases them, so the comparison ignores case.
    const headings = (await page.locator('h2').allInnerTexts()).map((text) => text.trim().toLowerCase());
    expect(headings[0]).toBe('sales');
    expect(headings[1]).toBe('the weakest step');

    const sales = await page.getByRole('heading', { name: 'Sales' }).boundingBox();
    const bottleneck = await page.getByRole('heading', { name: 'The weakest step' }).boundingBox();
    expect(sales?.y ?? 0).toBeLessThan(bottleneck?.y ?? 0);
  });

  test('names one gate with three numbers beside it', async ({ page }) => {
    await signIn(page);
    await page.goto('/weekly');

    const section = page.locator('section[aria-labelledby="bottleneck-heading"]');
    await expect(section.getByText('this week', { exact: false }).first()).toBeVisible();
    await expect(section.getByText('best week', { exact: false }).first()).toBeVisible();

    // The three numbers, labelled — one term for each.
    const terms = await section.locator('dt').allInnerTexts();
    expect(terms.map((text) => text.trim().toUpperCase())).toEqual(['VIEWS', 'CLICKS OUT', 'VISITS']);
    await expect(section.locator('dd')).toHaveCount(3);
  });

  test('tables each post with its views and clicks', async ({ page }) => {
    await signIn(page);
    await page.goto('/weekly');

    const table = page.getByRole('table');
    await expect(table).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Post' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Views' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Clicks out' })).toBeVisible();
    await expect(table.getByRole('rowheader', { name: 'post-12' })).toBeVisible();
  });

  test('shows the last change measured as worse, with the revert reachable by keyboard', async ({ page }) => {
    await signIn(page);
    await page.goto('/weekly');

    const card = page.locator('section[aria-labelledby="last-change-heading"]');
    await expect(card.getByText('It made things worse', { exact: false })).toBeVisible();
    await expect(card.getByText('baseline of 8', { exact: false })).toBeVisible();

    const revert = card.getByRole('button', { name: 'Propose the revert' });
    await revert.focus();
    await expect(revert).toBeFocused();
    await expect(revert).toBeEnabled();
  });

  test('is reachable from the main navigation', async ({ page }) => {
    await signIn(page);
    await page.getByRole('link', { name: 'Weekly read' }).click();
    await page.waitForURL('**/weekly');
    await expect(page.getByRole('heading', { level: 1, name: 'The Weekly read' })).toBeVisible();
  });

  test('sends an anonymous visitor to sign in', async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/weekly');
    await page.waitForURL('**/signin');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  });
});

test.describe('accessibility — WCAG 2.1 AA', () => {
  test('the Weekly read', async ({ page }) => {
    await signIn(page);
    await page.goto('/weekly');
    await scan(page);
  });
});
