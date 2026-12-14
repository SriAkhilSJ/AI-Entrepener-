/**
 * The screens, in a real browser.
 *
 * Each screen renders its main element; the keyboard order follows the DOM order
 * the design asked for; and every screen is scanned once at WCAG 2.1 AA — the four
 * the plan names plus `/setup`, which ships in this unit too.
 *
 * The server under test is a development build with PGlite seeded on boot, so
 * the suite needs no database service and no credentials (see playwright.config.ts).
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
    const axe = (window as unknown as { axe: { run: (context: Document, options: unknown) => Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[] }> } }).axe;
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

test.describe('the screens', () => {
  test('sign in renders, and the keyboard order is email → password → submit', async ({ page }) => {
    await page.goto('/signin');

    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();

    await page.getByLabel('Email').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Password')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeFocused();
  });

  test('a wrong password shows one plain line, never a code', async ({ page }) => {
    await page.goto('/signin');
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();

    const alert = page.locator('#main').getByRole('alert');
    await expect(alert).toHaveText('That email or password is not right.');
  });

  test('the queue renders cards, and the card actions are in reading order', async ({ page }) => {
    await signIn(page);

    await expect(page.getByRole('heading', { level: 1, name: 'Waiting for approval' })).toBeVisible();

    // A waiting card is the one with all three actions.
    const card = page
      .locator('article')
      .filter({ has: page.getByRole('button', { name: 'Approve', exact: true }) })
      .first();
    await expect(card).toBeVisible();

    const names = await card.getByRole('button').allInnerTexts();
    const edit = names.indexOf('Edit');
    const reject = names.indexOf('Reject');
    const approve = names.indexOf('Approve');
    // Edit, then Reject, then Approve — the reason is read before the last two.
    expect(edit).toBeGreaterThanOrEqual(0);
    expect(reject).toBeGreaterThan(edit);
    expect(approve).toBeGreaterThan(reject);
  });

  test('approving asks for a time, and the button waits for one', async ({ page }) => {
    await signIn(page);
    const card = page
      .locator('article')
      .filter({ has: page.getByRole('button', { name: 'Approve', exact: true }) })
      .first();
    await card.getByRole('button', { name: 'Approve', exact: true }).click();

    // Only the card being approved opens a picker, so the page-level locator is unique.
    await expect(page.getByLabel('When should it go out?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve at this time' })).toBeEnabled();
  });

  test('rejecting asks for one line first', async ({ page }) => {
    await signIn(page);
    const card = page
      .locator('article')
      .filter({ has: page.getByRole('button', { name: 'Reject', exact: true }) })
      .first();
    await card.getByRole('button', { name: 'Reject', exact: true }).click();

    await expect(page.getByLabel('Why not? (one line)')).toBeVisible();
    // The form's own Reject button waits for a line.
    const rejectingCard = page.locator('article').filter({ has: page.getByLabel('Why not? (one line)') });
    await expect(rejectingCard.getByRole('button', { name: 'Reject', exact: true })).toBeDisabled();
  });

  test('activity renders its list with timestamps and sentences', async ({ page }) => {
    await signIn(page);
    await page.goto('/activity');

    await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeVisible();
    await expect(page.locator('.activity li').first()).toBeVisible();
  });

  test('settings renders the niche, the model block and the token cap', async ({ page }) => {
    await signIn(page);
    await page.goto('/settings');

    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.getByLabel('What this account is about')).toHaveValue(/freelancers/);
    await expect(page.getByLabel('Tokens a day')).toHaveValue('4000');
    await expect(page.getByRole('heading', { name: 'Model' })).toBeVisible();
  });

  test('the first-run screen renders both steps', async ({ page }) => {
    await signIn(page);
    await page.goto('/setup');

    await expect(page.getByRole('heading', { level: 1, name: 'First run' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Step 1 of 2/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Step 2 of 2/ })).toBeVisible();
    // No skip: the niche is the one field, and it is labelled.
    await expect(page.getByLabel('What are you interested in?')).toBeVisible();
  });

  test('a page behind the login sends an anonymous visitor to sign in', async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/queue');
    await page.waitForURL('**/signin');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  });
});

test.describe('accessibility — WCAG 2.1 AA, one scan per screen', () => {
  test('sign in', async ({ page }) => {
    await page.goto('/signin');
    await scan(page);
  });

  test('setup', async ({ page }) => {
    await signIn(page);
    await page.goto('/setup');
    await scan(page);
  });

  test('queue', async ({ page }) => {
    await signIn(page);
    await scan(page);
  });

  test('activity', async ({ page }) => {
    await signIn(page);
    await page.goto('/activity');
    await scan(page);
  });

  test('settings', async ({ page }) => {
    await signIn(page);
    await page.goto('/settings');
    await scan(page);
  });
});
