/**
 * A disconnected app is still a working app (u2-voice, BR1.3, AC2.1.1).
 *
 * One banner says Instagram is not connected and points at the screen that fixes
 * it; the queue, the activity list and the settings keep loading and keep showing
 * their content. Nothing on any of them leaks a token.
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

test.describe('while Instagram is not connected', () => {
  test('one banner says so on every screen, with a way to connect', async ({ page }) => {
    await signIn(page);

    const banner = page.getByRole('main').getByRole('status').filter({ hasText: 'Instagram is not connected yet' });
    await expect(banner).toBeVisible();
    await expect(banner.getByRole('link', { name: 'Connect Instagram' })).toHaveAttribute('href', '/connection');

    await page.goto('/activity');
    await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Instagram is not connected yet' })).toBeVisible();

    await page.goto('/settings');
    await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'Instagram is not connected yet' })).toBeVisible();
  });

  test('the queue, activity and settings still load and still show their content', async ({ page }) => {
    await signIn(page);

    await expect(page.getByRole('heading', { level: 1, name: 'Waiting for approval' })).toBeVisible();
    await expect(page.locator('article').first()).toBeVisible();

    await page.goto('/activity');
    await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeVisible();
    await expect(page.locator('.activity li').first()).toBeVisible();

    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.getByLabel('Tokens a day')).toHaveValue('4000');
  });

  test('no screen shows a token or a fragment of one', async ({ page }) => {
    await signIn(page);

    for (const path of ['/queue', '/activity', '/settings', '/connection']) {
      await page.goto(path);
      const text = await page.locator('body').innerText();
      expect(text).not.toContain('v1.');
      expect(text).not.toContain('Bearer ');
      expect(text).not.toContain('IGQV');
    }
  });

  test('the connection screen joins the accessibility scan', async ({ page }) => {
    await signIn(page);
    await page.goto('/connection');

    await page.addScriptTag({ path: AXE_PATH });
    const violations = await page.evaluate(async () => {
      const axe = (window as unknown as {
        axe: { run: (context: Document, options: unknown) => Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[] }> };
      }).axe;
      const result = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
      return result.violations.map((violation) => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length }));
    });
    expect(violations, `axe violations: ${JSON.stringify(violations)}`).toEqual([]);
  });
});
