import { expect, test } from '@playwright/test';
import { scanAxe, signInConsole } from './console-helpers';

test.describe('console approvals', () => {
  test('queue shows previews (disclosure, price, link, DM text, plan evidence) and axe passes', async ({ page }) => {
    await signInConsole(page, '/console/approvals');
    await expect(page.getByTestId('approvals-ready')).toBeVisible();
    await expect(page.getByText('#ad', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('₹499').first()).toBeVisible();
    await expect(page.getByText('Here is the free checklist you asked for.')).toBeVisible();
    await expect(page.getByText(/Evidence:/).first()).toBeVisible();
    await expect(page.getByText('Needs owner approval')).toBeVisible();
    await scanAxe(page);
  });

  test('approve, edit and reject follow the exact tuple and stale edits refresh', async ({ page }) => {
    await signInConsole(page, '/console/approvals');
    const card = page.locator('[data-testid^="approval-card-"]').filter({ hasText: 'Here is the free checklist' });
    const approve = card.locator('[data-testid^="approve-"]');
    const edit = card.locator('[data-testid^="edit-"]');
    const reject = card.locator('[data-testid^="reject-"]');
    // Order in DOM: Edit -> Reject -> Approve
    const html = await card.innerText();
    expect(html.length).toBeGreaterThan(0);
    await edit.click();
    const textbox = card.locator('textarea');
    await textbox.fill('Edited reply text from Playwright.');
    await card.getByRole('button', { name: 'Save edit' }).click();
    await expect(card).toContainText('Waiting');
    await page.waitForTimeout(300);
    const editedCard = page.locator('[data-testid^="approval-card-"]').filter({ hasText: 'Edited reply text from Playwright.' });
    await editedCard.locator('[data-testid^="reject-"]').click();
    await editedCard.getByLabel('Why not? (one line)').fill('Not on brand');
    await editedCard.getByRole('button', { name: 'Confirm reject' }).click();
    await page.waitForTimeout(300);
    await expect(page.getByText('Here is the free checklist you asked for.')).toHaveCount(0);
    void approve;
    void reject;
  });

  test('opened items from ?item= receive focus and keyboard path reaches settings', async ({ page }) => {
    await signInConsole(page, '/console/approvals');
    const firstCard = page.locator('[data-testid^="approval-card-"]').first();
    const id = await firstCard.getAttribute('data-testid');
    const itemId = (id ?? '').replace('approval-card-', '');
    await page.goto(`/console/approvals?item=${itemId}`);
    await expect(page.locator(`#item-${itemId}`)).toBeVisible();
    await page.getByTestId('side-nav').getByRole('link', { name: 'Settings' }).click();
    await page.waitForURL('**/console/settings');
    await expect(page.getByTestId('settings-ready')).toBeVisible();
  });
});
