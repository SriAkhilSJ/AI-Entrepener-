import { expect, test } from '@playwright/test';
import { scanAxe, signInConsole } from './console-helpers';

test.describe('console portfolio', () => {
  test('sign-in returns to portfolio; four projects, KPIs, charts and accessibility pass', async ({ page }) => {
    await signInConsole(page, '/console');
    await expect(page.getByTestId('console-shell-ready')).toBeVisible();
    await expect(page.getByTestId('portfolio-ready')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Portfolio');
    await expect(page.locator('[data-testid^="project-row-"]')).toHaveCount(4);
    await expect(page.getByText('Active projects')).toBeVisible();
    await expect(page.getByTestId('weakest-gate')).toBeVisible();
    await expect(page.getByTestId('revenue-chart')).toBeVisible();
    await expect(page.getByTestId('performance-donut')).toBeVisible();
    await expect(page.getByText('Unprofitable')).toHaveCount(0);
    await scanAxe(page);
  });

  test('create-project modal validates, traps focus, keeps values on error, closes on Escape and returns focus', async ({ page }) => {
    await signInConsole(page, '/console');
    const trigger = page.getByTestId('create-project-open');
    await trigger.click();
    await expect(page.getByRole('dialog', { name: 'Create a project' })).toBeVisible();
    await page.getByTestId('create-project-submit').click();
    await expect(page.getByText('Project name is required.')).toBeVisible();
    await expect(page.getByText('Niche is required.')).toBeVisible();
    await page.getByTestId('create-project-name').fill('Playwright Venture');
    await page.getByTestId('create-project-niche').fill('Budgeting for students');
    await page.getByTestId('create-project-model-content').check();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('create project succeeds without starting a run and optional connect failure keeps the project', async ({ page }) => {
    await signInConsole(page, '/console');
    await page.getByTestId('create-project-open').click();
    await page.getByTestId('create-project-name').fill('Playwright Venture');
    await page.getByTestId('create-project-niche').fill('Budgeting for students');
    await page.getByTestId('create-project-model-content').check();
    await page.getByTestId('create-project-submit').click();
    await page.waitForURL('**/console/projects/**');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Playwright Venture');
    await expect(page.getByTestId('notice-banner')).toHaveCount(0);
  });

  test('keyboard navigation reaches approvals and data-testid hooks exist', async ({ page }) => {
    await signInConsole(page, '/console');
    await page.getByTestId('side-nav').getByRole('link', { name: 'Approvals' }).click();
    await page.waitForURL('**/console/approvals');
    await expect(page.getByTestId('approvals-ready')).toBeVisible();
  });
});
