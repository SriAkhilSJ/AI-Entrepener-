/**
 * `/connection` in a real browser (u2-voice, AC2.2.1, frontend-components.md).
 *
 * The state is text, the token field is a password field with a visible label, the
 * keyboard reaches the one action in reading order, and the screen passes axe at
 * WCAG 2.1 AA. The e2e database is seeded and has no connection row, so the state
 * under test is `Not connected` — the state a first-time owner sees.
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

test.describe('the connection screen', () => {
  test('renders the state as text, the token field and the history', async ({ page }) => {
    await signIn(page);
    await page.goto('/connection');

    await expect(page.getByRole('heading', { level: 1, name: 'Instagram connection' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Not connected' })).toBeVisible();
    await expect(page.getByText('Nothing will post until you connect Instagram.')).toBeVisible();

    const token = page.getByLabel('Access token');
    await expect(token).toBeVisible();
    await expect(token).toHaveAttribute('type', 'password');

    await expect(page.getByRole('button', { name: 'Verify and connect' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Recent checks' })).toBeVisible();
  });

  test('the keyboard goes from the token field to the action once there is a token', async ({ page }) => {
    await signIn(page);
    await page.goto('/connection');

    const field = page.getByLabel('Access token');
    const action = page.getByRole('button', { name: 'Verify and connect' });

    // With nothing pasted there is nothing to submit, so the action is disabled and
    // therefore not in the tab order at all — Tab from the field must not land on it.
    await expect(action).toBeDisabled();
    await field.focus();
    await page.keyboard.press('Tab');
    await expect(action).not.toBeFocused();

    // With a token the action is live, and it is the very next stop.
    await field.fill('a-token-shaped-string-that-is-long-enough-to-pass-40');
    await expect(action).toBeEnabled();
    await field.focus();
    await page.keyboard.press('Tab');
    await expect(action).toBeFocused();
  });

  test('the verify button waits for a token', async ({ page }) => {
    await signIn(page);
    await page.goto('/connection');

    await expect(page.getByRole('button', { name: 'Verify and connect' })).toBeDisabled();
    await page.getByLabel('Access token').fill('a-token-shaped-string-that-is-long-enough-to-pass-40');
    await expect(page.getByRole('button', { name: 'Verify and connect' })).toBeEnabled();
  });

  test('a build that cannot reach Instagram says so, and clears the token', async ({ page }) => {
    await signIn(page);
    await page.goto('/connection');

    await page.getByLabel('Access token').fill('a-token-shaped-string-that-is-long-enough-to-pass-40');
    await page.getByRole('button', { name: 'Verify and connect' }).click();

    // No live permission in e2e: the answer is the build's own sentence, never a
    // stack and never "the database is not responding".
    const alert = page.getByRole('main').getByRole('alert');
    await expect(alert).toContainText('This build is not allowed to reach Instagram.');
    await expect(page.getByLabel('Access token')).toHaveValue('');
  });

  test('passes axe at WCAG 2.1 AA', async ({ page }) => {
    await signIn(page);
    await page.goto('/connection');
    await scan(page);
  });
});
