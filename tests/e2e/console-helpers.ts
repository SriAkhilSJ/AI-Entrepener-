import { createRequire } from 'node:module';
import { expect, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');
export const CONSOLE_OWNER = { email: 'owner@example.com', password: 'correct-horse-battery' };

export async function signInConsole(page: Page, target = '/console'): Promise<void> {
  await page.goto(target);
  await page.waitForURL('**/signin**');
  await page.getByLabel('Email').fill(CONSOLE_OWNER.email);
  await page.getByLabel('Password').fill(CONSOLE_OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(`**${target.split('?')[0]}**`);
}

export async function scanAxe(page: Page): Promise<void> {
  await page.addScriptTag({ path: AXE_PATH });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as {
      axe: { run: (context: Document, options: unknown) => Promise<{ violations: { id: string; nodes: unknown[] }[] }> };
    }).axe;
    const result = await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] });
    return result.violations.map((v) => ({ id: v.id, nodes: v.nodes.length }));
  });
  expect(violations, `axe violations: ${JSON.stringify(violations)}`).toEqual([]);
}
