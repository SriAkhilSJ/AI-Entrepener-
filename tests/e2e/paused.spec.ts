/**
 * The pause screen, in a real browser (u3-mind, plan Step 12; functional-spec §4).
 *
 * While paused the Weekly read opens with the summary and **exactly two choices** —
 * change the niche, or stop — in reading order, with no third option and no
 * hidden resume. Neither choice publishes anything: both are an owner decision on
 * this screen, and drafts still wait for approval in the queue.
 *
 * The pause is set through the app's own Settings screen, and lifted again at the
 * end of this file, so the rest of the suite runs against a running workspace.
 */

import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');

const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery' };
/** The niche the seed ships with, restored so the rest of the suite sees it. */
const SEED_NICHE = 'small-business finance for Indian freelancers';

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page): Promise<void> {
  await page.goto('/signin');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/queue');
}

async function pauseTheMachine(page: Page): Promise<void> {
  await page.goto('/settings');
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  if (await pause.isVisible()) {
    await pause.click();
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  }
}

async function resumeTheMachine(page: Page): Promise<void> {
  await page.goto('/settings');
  const resume = page.getByRole('button', { name: 'Resume', exact: true });
  if (await resume.isVisible()) {
    await resume.click();
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  }
}

/**
 * A failure in one test skips the rest of this serial file, so the workspace is
 * put back as it was — running, with the seeded niche — here as well: the Weekly
 * read's and the screens' own specs must not inherit this file's choices.
 */
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await signIn(page);
  await resumeTheMachine(page);

  await page.goto('/settings');
  const niche = page.getByLabel('What this account is about');
  if ((await niche.inputValue()) !== SEED_NICHE) {
    await niche.fill(SEED_NICHE);
    await niche.blur();
    await expect(page.getByText('Saved. It applies from the next run.')).toBeVisible();
  }

  await page.close();
});

test('while paused, the page opens with the summary and exactly two choices', async ({ page }) => {
  await signIn(page);
  await pauseTheMachine(page);
  await page.goto('/weekly');

  const summary = page.locator('section[aria-labelledby="paused-heading"]');
  await expect(summary.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await expect(summary.getByText('weeks in a row with no sale', { exact: false })).toBeVisible();

  // Two, and only two: the choices name themselves.
  const choices = summary.getByRole('button');
  await expect(choices).toHaveCount(2);
  await expect(summary.getByRole('button', { name: 'Change the niche' })).toBeVisible();
  await expect(summary.getByRole('button', { name: 'Stop' })).toBeVisible();

  // No hidden third way back.
  await expect(summary.getByRole('button', { name: /resume/i })).toHaveCount(0);
});

test('the two choices are in reading order for a keyboard', async ({ page }) => {
  await signIn(page);
  await pauseTheMachine(page);
  await page.goto('/weekly');

  const niche = page.getByLabel('Change the niche');
  const changeNiche = page.getByRole('button', { name: 'Change the niche' });
  const reason = page.getByLabel('One line on why you’re stopping');
  const stop = page.getByRole('button', { name: 'Stop', exact: true });

  // Both choices need their line before they enter the tab order — a disabled
  // button is skipped, and that is the form's own rule.
  await niche.fill('small-business finance for designers');
  await reason.fill('this niche is not for me');

  await niche.focus();
  await page.keyboard.press('Tab');
  await expect(changeNiche).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reason).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(stop).toBeFocused();
});

test('stop needs one line, records it, and publishes nothing', async ({ page }) => {
  await signIn(page);
  await pauseTheMachine(page);

  // The queue before the choice.
  await page.goto('/queue');
  const cardsBefore = await page.locator('article').count();

  await page.goto('/weekly');
  const stop = page.getByRole('button', { name: 'Stop', exact: true });
  await expect(stop).toBeDisabled();

  await page.getByLabel('One line on why you’re stopping').fill('this niche is not for me');
  await expect(stop).toBeEnabled();
  await stop.click();

  await expect(page.getByText('Recorded. Everything stays readable', { exact: false })).toBeVisible();

  // Nothing was published and nothing was added to the queue.
  await page.goto('/queue');
  expect(await page.locator('article').count()).toBe(cardsBefore);

  await page.goto('/activity');
  await expect(page.getByText('this niche is not for me', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('published', { exact: false })).toHaveCount(0);
});

test('changing the niche is the way back, and publishes nothing', async ({ page }) => {
  await signIn(page);
  await pauseTheMachine(page);

  await page.goto('/queue');
  const cardsBefore = await page.locator('article').count();

  await page.goto('/weekly');
  await page.getByLabel('Change the niche').fill('small-business finance for designers');
  await page.getByRole('button', { name: 'Change the niche' }).click();

  // The pause lifts, so the summary — and both of its choices — are gone.
  await expect(page.getByRole('heading', { name: 'Paused' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Resume' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Sales' })).toBeVisible();

  await page.goto('/queue');
  expect(await page.locator('article').count()).toBe(cardsBefore);

  await page.goto('/activity');
  await expect(page.getByText('published', { exact: false })).toHaveCount(0);

  // The machine is running again, and the niche is the new one.
  await page.goto('/settings');
  await expect(page.getByLabel('What this account is about')).toHaveValue(/designers/);
});

test('the paused screen is scanned at WCAG 2.1 AA', async ({ page }) => {
  await signIn(page);
  await pauseTheMachine(page);
  await page.goto('/weekly');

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

  // Leave the workspace running for the rest of the suite.
  await resumeTheMachine(page);
});
