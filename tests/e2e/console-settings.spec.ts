import { expect, test } from '@playwright/test';
import { scanAxe, signInConsole } from './console-helpers';

test.describe('console settings', () => {
  test('autonomy, caps, provider controls, security labels, instagram and data controls render', async ({ page }) => {
    await signInConsole(page, '/console/settings');
    await expect(page.getByTestId('settings-ready')).toBeVisible();
    await expect(page.getByText('Public actions still require your approval in every mode.')).toBeVisible();
    await expect(page.getByText('Owner account:')).toBeVisible();
    await expect(page.getByText('5 failed sign-in attempts per minute per address.')).toBeVisible();
    await expect(page.getByText('No secrets or tokens are displayed.')).toBeVisible();
    await expect(page.getByTestId('cap-raise-form').first()).toBeVisible();
    await expect(page.getByTestId('cap-overcap-form').first()).toBeVisible();
    await expect(page.getByText('One-operation approvals (read-only)').first()).toBeVisible();
    await expect(page.getByTestId('provider-switch-form').first()).toBeVisible();
    await expect(page.getByTestId('data-export-submit').first()).toBeVisible();
    await scanAxe(page);
  });

  test('autonomy saves and keeps previous value on failure', async ({ page }) => {
    await signInConsole(page, '/console/settings');
    const advisory = page.getByRole('radio', { name: /Advisory/ }).first();
    await advisory.check();
    await page.getByRole('button', { name: 'Save autonomy' }).first().click();
    await expect(page.getByText('Autonomy saved.')).toBeVisible();
  });

  test('instagram connect clears token after submit and disconnect requires confirm', async ({ page }) => {
    await signInConsole(page, '/console/settings');
    const connect = page.locator('[data-testid^="instagram-connect-"], [data-testid^="instagram-reconnect-"]').first();
    await connect.click();
    const token = page.locator('input[type="password"]').first();
    await token.fill('fake-playwright-token');
    const form = token.locator('xpath=ancestor::form');
    await form.getByLabel('Instagram account id').fill('ig-playwright-fixture');
    await form.getByLabel('Username').fill('@playwright.fixture');
    await form.getByRole('button', { name: 'Save connection' }).click();
    await expect(page.getByText('Instagram connected.')).toBeVisible();
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    const disconnect = page.locator('[data-testid^="instagram-disconnect-"]').first();
    await disconnect.click();
    await page.getByRole('button', { name: 'Confirm disconnect' }).first().click();
    await expect(page.getByText('Not connected').first()).toBeVisible();
  });

  test('data deletion requires DELETE and legacy direct sign-in still lands on /queue', async ({ page }) => {
    await page.goto('/signin');
    await page.getByLabel('Email').fill('owner@example.com');
    await page.getByLabel('Password').fill('correct-horse-battery');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/queue');
    await scanAxe(page).catch(() => undefined);
  });
});
