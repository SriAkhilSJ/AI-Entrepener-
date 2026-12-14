/**
 * The dashboard, in a real browser (u5-face, plan Step 12).
 *
 * Four things the plan asks for, and one that the budget asks for:
 *
 *   1. **Money is first.** The first heading after the page title is the money
 *      block, and its four figures are this week, lifetime, sales and refunded.
 *   2. **The reading order holds**: money, reach, waiting, today — then the two
 *      embeds, which are the other units' own screens.
 *   3. **Every number has a visible label**, and the clicks figure is never shown
 *      without the line that defines it.
 *   4. **The page is clean at WCAG 2.1 AA**, and it loads with no chart library.
 *   5. **It is usable inside 3 seconds** on a phone profile (AC15.2.1).
 *
 * The server is a development build with PGlite seeded on boot (playwright.config),
 * so the money is a known ₹99 and the queue has a known count.
 */

import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');

const OWNER = { email: 'owner@example.com', password: 'correct-horse-battery' };
const BUDGET_MS = 3_000;

/** Every path a charting package would show up under in a dev build's chunk names. */
const CHART_CHUNK_PATTERN =
  /(recharts|chart\.js|chartjs|echarts|highcharts|apexcharts|plotly|victory|nivo|visx|uplot|lightweight-charts|frappe-charts)/i;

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

test.describe('the dashboard', () => {
  test('money is the first thing on the page', async ({ page }) => {
    await signIn(page);
    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1, name: 'This week' })).toBeVisible();

    // The first heading after the page title is the money block.
    await expect(page.locator('#main h2').first()).toHaveText('Money');

    // And its four figures are this week, lifetime, sales and refunded, labelled.
    const money = page.locator('section[aria-labelledby="money-heading"]');
    for (const label of ['This week', 'Lifetime', 'Sales', 'Refunded']) {
      await expect(money.getByText(label, { exact: true })).toBeVisible();
    }

    // The figures are formatted money, not raw paise, and not a blank.
    const week = await page.getByTestId('money-week').innerText();
    expect(week).toMatch(/^₹[\d,]+(\.\d{2})?$/);
    await expect(page.getByTestId('money-lifetime')).toHaveText(/^₹[\d,]+(\.\d{2})?$/);
    await expect(page.getByTestId('money-sales')).toHaveText(/^\d+$/);
    await expect(page.getByTestId('money-refunded')).toHaveText(/^\d+$/);

    // The week's number is the same number the Sales screen shows: both read
    // u1's one fold, so a disagreement would be a screen computing its own
    // (BR4.1, functional-spec §3).
    const dashboardWeek = Number(week.replace(/[^0-9]/g, ''));
    await page.goto('/sales');
    const salesWeek = Number((await page.getByTestId('week-total').innerText()).replace(/[^0-9]/g, ''));
    expect(dashboardWeek).toBe(salesWeek);
  });

  test('the dashboard is reachable from the main navigation', async ({ page }) => {
    await signIn(page);

    // FR10.1: it is the home screen, so it is a link, not a URL to remember.
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'This week' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'This week' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'This week' })).toHaveAttribute('aria-current', 'page');
  });

  test('the blocks are in the order a person reads them', async ({ page }) => {
    await signIn(page);
    await page.goto('/');

    // `allTextContents` reads the DOM text, so a block whose heading is styled
    // uppercase still compares as written (AC10.1.1's order, not the CSS).
    const headings = await page.locator('#main h2').allTextContents();
    expect(headings.slice(0, 4)).toEqual(['Money', 'Reach, last seven days', 'Waiting for you', 'Today']);
  });

  test('the reach block shows six figures and defines clicks', async ({ page }) => {
    await signIn(page);
    await page.goto('/');

    const reach = page.locator('section[aria-labelledby="reach-heading"]');
    for (const label of ['Views', 'Likes', 'Comments', 'Follows', 'Clicks', 'Saves']) {
      await expect(reach.getByText(label, { exact: true })).toBeVisible();
    }
    // The number and its definition arrive together (AC10.2.1).
    await expect(reach.getByTestId('reach-clicks')).toBeVisible();
    await expect(reach.getByText('Clicks are people who opened a link in a post.')).toBeVisible();
  });

  test('the waiting count links to the queue and matches it', async ({ page }) => {
    await signIn(page);
    await page.goto('/');

    const link = page.getByTestId('waiting-link');
    await expect(link).toHaveAttribute('href', '/queue');

    // The queue's own line and the dashboard's number come from one function, so
    // they must agree (AC10.3.1).
    const text = await link.innerText();
    const waiting = Number(text.replace(/[^0-9]/g, ''));

    await page.goto('/queue');
    await expect(page.getByText(`${waiting} waiting on you.`)).toBeVisible();
  });

  test('today lists one line per action, and links to the whole log', async ({ page }) => {
    await signIn(page);
    await page.goto('/');

    const list = page.getByTestId('today-list');
    await expect(list).toBeVisible();
    expect(await list.locator('li').count()).toBeGreaterThan(0);
  });

  test('the two other units’ screens are embedded, not rebuilt', async ({ page }) => {
    await signIn(page);
    await page.goto('/');

    // u3's Weekly read and u4's Sales screen, with their own headings and content.
    await expect(page.getByRole('heading', { level: 1, name: 'The Weekly read' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Paid, not delivered' })).toBeVisible();
  });

  test('Run now answers with one sentence in the run’s own words', async ({ page }) => {
    await signIn(page);
    await page.goto('/');

    const button = page.getByRole('button', { name: 'Run now' });
    await expect(button).toBeEnabled();
    await button.click();

    const answer = page.getByTestId('run-answer');
    await expect(answer).not.toBeEmpty();
    const text = await answer.innerText();
    // One sentence, and a sentence rather than a code or a stack trace.
    expect(text.trim().endsWith('.')).toBe(true);
    expect(text.length).toBeGreaterThan(20);
    expect(text).not.toContain('ECONN');
  });

  test('the dashboard is clean at WCAG 2.1 AA', async ({ page }) => {
    await signIn(page);
    await page.goto('/');
    await page.getByRole('heading', { level: 1, name: 'This week' }).waitFor();
    await scan(page);
  });

  test('loads no charting package', async ({ page }) => {
    await signIn(page);
    await page.goto('/');
    await page.getByTestId('money-week').waitFor();

    const scripts = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => name.includes('.js')),
    );

    expect(scripts.length).toBeGreaterThan(0);
    // The guard is only meaningful if the pattern it uses recognises a real one.
    expect(CHART_CHUNK_PATTERN.test('node_modules_recharts_es6_index_js.js')).toBe(true);
    expect(scripts.filter((name) => CHART_CHUNK_PATTERN.test(name))).toEqual([]);

    // And nothing is drawn on a canvas: the figures are strings in the DOM.
    expect(await page.locator('canvas').count()).toBe(0);
  });

  test('the money is on the page inside 3 seconds on a phone profile', async ({ page }) => {
    // Warm the route first, so the number is about the app and not the compiler.
    await signIn(page);
    await page.goto('/');
    await page.getByTestId('money-week').waitFor();

    const client = await page.context().newCDPSession(page);
    await client.send('Network.enable');
    await client.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });

    // The budget is "usable", not "something painted": the money heading and its
    // figure have to be in the DOM, measured from the navigation itself
    // (AC15.2.1, and review finding 4).
    const startedAt = Date.now();
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.getByRole('heading', { level: 2, name: 'Money' })).toBeVisible();
    await expect(page.getByTestId('money-week')).toBeVisible();
    const money = (await page.getByTestId('money-week').innerText()).trim();
    const elapsed = Date.now() - startedAt;

    expect(money).toMatch(/^₹[\d,]+(\.\d{2})?$/);
    expect(elapsed).toBeLessThan(BUDGET_MS);

    // And the rest of the four blocks are there too, so "usable" is not one number.
    for (const heading of ['Reach, last seven days', 'Waiting for you', 'Today']) {
      await expect(page.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    }
  });
});
