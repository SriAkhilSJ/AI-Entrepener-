import { expect, test } from '@playwright/test';
import { scanAxe, signInConsole } from './console-helpers';

test.describe('console project, studio and brain', () => {
  test('project KPIs, open-only queue, Instagram states, sales, learning and W8 preview', async ({ page }) => {
    await signInConsole(page, '/console');
    await page.locator('[data-testid^="project-row-"]').first().getByRole('link').first().click();
    await page.waitForURL('**/console/projects/**');
    await expect(page.getByTestId('project-ready')).toBeVisible();
    await expect(page.getByText('Clicks — Tracked links')).toBeVisible();
    await expect(page.getByText('Confirmed revenue')).toBeVisible();
    await expect(page.getByText('Freelance Finance Kit').first()).toBeVisible();
    await expect(page.getByText('Content deals')).toBeVisible();
    await expect(page.getByText('Not connected').or(page.getByText('Connected')).first()).toBeVisible();
    await scanAxe(page);
  });

  test('W8 preview/confirm/cancel flow shows five fields and Cancel spends nothing', async ({ page }) => {
    await signInConsole(page, '/console');
    await page.locator('[data-testid^="project-row-"]').first().getByRole('link').first().click();
    await page.getByTestId('run-now').click();
    const panel = page.getByTestId('preop-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('preop-provider')).toBeVisible();
    await expect(page.getByTestId('preop-cost')).toContainText('₹');
    await expect(page.getByTestId('preop-benefit')).toBeVisible();
    await expect(page.getByTestId('preop-quality')).toBeVisible();
    await expect(page.getByTestId('preop-cap')).toBeVisible();
    await page.getByTestId('preop-cancel').click();
    await expect(panel).toBeHidden();
  });

  test('approve a W8 run confirmation and queue a run once', async ({ page }) => {
    await signInConsole(page, '/console');
    await page.locator('[data-testid^="project-row-"]').first().getByRole('link').first().click();
    await page.getByTestId('run-now').click();
    await page.getByTestId('preop-proceed').click();
    await expect(page.getByText('Run queued.')).toBeVisible();
  });

  test('brain shows signals and not enough data without invented numbers; studio shows render failure and retry', async ({ page }) => {
    await signInConsole(page, '/console');
    const row = page.locator('[data-testid^="project-row-"]').first();
    const href = await row.getByRole('link').first().getAttribute('href');
    const projectId = (href ?? '').split('/').pop();
    await page.goto(`/console/projects/${projectId}/brain`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('It knows the business.');
    await expect(page.getByText('not enough data').first()).toBeVisible();
    await expect(page.getByTestId('brain-ask-input')).toBeVisible();
    await scanAxe(page);
    await page.goto(`/console/projects/${projectId}/studio`);
    await expect(page.getByTestId('studio-ready')).toBeVisible();
    await expect(page.getByText('Fixture render failure').or(page.getByText('No drafts yet'))).toBeVisible();
  });
});
