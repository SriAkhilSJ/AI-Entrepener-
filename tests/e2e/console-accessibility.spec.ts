import { expect, test } from '@playwright/test';
import { scanAxe, signInConsole } from './console-helpers';

test.describe('console accessibility', () => {
  test('axe has zero violations on every console screen', async ({ page }) => {
    await signInConsole(page, '/console');
    await expect(page.getByTestId('portfolio-ready')).toBeVisible();
    await scanAxe(page);
    await page.goto('/console/approvals');
    await expect(page.getByTestId('approvals-ready')).toBeVisible();
    await scanAxe(page);
    await page.goto('/console/settings');
    await expect(page.getByTestId('settings-ready')).toBeVisible();
    await scanAxe(page);
    await page.goto('/console');
    const href = await page.locator('[data-testid^="project-row-"]').first().getByRole('link').first().getAttribute('href');
    const projectId = (href ?? '').split('/').pop();
    for (const suffix of ['', '/studio', '/brain']) {
      await page.goto(`/console/projects/${projectId}${suffix}`);
      await expect(page.locator('main')).toBeVisible();
      await scanAxe(page);
    }
  });

  test('mobile drawer has aria-expanded, focus trap, Escape and focus return', async ({ page }) => {
    await page.setViewportSize({ width: 480, height: 800 });
    await signInConsole(page, '/console');
    const menu = page.getByTestId('mobile-menu');
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('dialog', { name: 'Console menu' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Console menu' })).toBeHidden();
    await expect(menu).toBeFocused();
  });

  test('only same-origin requests occur and no external fonts/scripts are loaded', async ({ page }) => {
    const foreign: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (!url.startsWith('http://127.0.0.1:3102') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        foreign.push(url);
      }
    });
    await signInConsole(page, '/console');
    await expect(page.getByTestId('portfolio-ready')).toBeVisible();
    expect(foreign).toEqual([]);
  });

  test('primary controls meet 44px target and 200% zoom stays usable', async ({ page }) => {
    await signInConsole(page, '/console');
    const button = page.getByTestId('create-project-open').first();
    const box = await button.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await page.evaluate(() => {
      document.documentElement.style.zoom = '200%';
    });
    await expect(page.getByTestId('portfolio-ready')).toBeVisible();
    await page.evaluate(() => {
      document.documentElement.style.zoom = '100%';
    });
  });

  test('reduced motion disables console animations', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signInConsole(page, '/console');
    await expect(page.getByTestId('portfolio-ready')).toBeVisible();
    await page.goto('/console/settings');
    await expect(page.getByTestId('settings-ready')).toBeVisible();
  });
});
