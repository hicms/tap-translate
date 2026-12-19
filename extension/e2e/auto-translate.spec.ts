import path from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { extTest as test, expectExt as expect } from './helpers/ext-fixture';
import { seedSettings } from './helpers/ext-control';

async function screenshot(page: Page, name: string): Promise<void> {
  if (process.env.TAP_TRANSLATE_QA_DIR) await page.screenshot({ path: path.join(process.env.TAP_TRANSLATE_QA_DIR, name) });
}

test('auto-translate section manages sites and asks for the access each change needs', async ({ extContext, extensionId, sw }) => {
  await seedSettings(extContext, extensionId, { apiBase: 'https://api.example.com/v1', uiLocale: 'en', targetLang: 'en' });
  await sw.evaluate(() => chrome.storage.sync.set({
    siteRules: [
      { host: 'example.com', auto: true, subdomains: true },
      { host: 'news.test', auto: true, mode: 'replace' },
      { host: 'blocked.test', disabled: true },
    ],
  }));
  const page = await extContext.newPage();
  // The native permission dialog cannot be clicked from a test, so the request is recorded and granted instead.
  await page.addInitScript(() => {
    const asked: string[][] = [];
    Object.assign(window, { asked });
    chrome.permissions.request = async (query) => {
      asked.push(query.origins ?? []);
      return true;
    };
  });
  const asked = () => page.evaluate(() => (window as unknown as { asked: string[][] }).asked);
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/settings/auto`);

  const rows = page.locator('.auto-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'news.test' }).locator('.auto-access .hint')).toHaveText('Needs site access');
  await screenshot(page, 'auto-translate-section.png');

  await rows.filter({ hasText: 'news.test' }).getByRole('button', { name: 'Grant access' }).click();
  expect(await asked()).toEqual([['https://news.test/*']]);

  await page.locator('#autoSiteHost input').fill('Shop.Test');
  await page.locator('#autoSiteAdd').click();
  await expect(rows).toHaveCount(3);
  await rows.filter({ hasText: 'news.test' }).getByLabel('Include subdomains').check();
  await page.getByRole('button', { name: 'Remove example.com from auto-translate' }).click();
  await expect(rows).toHaveCount(2);
  await page.locator('#autoSiteSearch input').fill('shop');
  await expect(rows).toHaveCount(1);
  await page.locator('#autoSiteSearch input').fill('');

  await page.locator('#saveBtn').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved');
  expect((await asked()).at(-1)).toEqual(['https://*.news.test/*', 'https://shop.test/*']);
  expect(await sw.evaluate(async () => (await chrome.storage.sync.get('siteRules')).siteRules)).toEqual([
    { host: 'news.test', auto: true, mode: 'replace', subdomains: true },
    { host: 'blocked.test', disabled: true },
    { host: 'shop.test', auto: true },
  ]);

  await page.getByLabel('Select all shown sites').check();
  await page.getByRole('button', { name: 'Remove selected (2)' }).click();
  await expect(rows).toHaveCount(0);
  await expect(page.locator('#autoSiteEmpty')).toBeVisible();
  await page.locator('#saveBtn').click();
  await expect(page.locator('#saveStatus')).toContainText('Saved');
  expect(await sw.evaluate(async () => (await chrome.storage.sync.get('siteRules')).siteRules)).toEqual([
    { host: 'blocked.test', disabled: true },
  ]);
});

test('auto-translate section has no serious accessibility violations and locks subdomains on single-label hosts', async ({ extContext, extensionId, sw }) => {
  await seedSettings(extContext, extensionId, { apiBase: 'https://api.example.com/v1', uiLocale: 'en' });
  await sw.evaluate(() => chrome.storage.sync.set({ siteRules: [{ host: 'localhost', auto: true }] }));
  const page = await extContext.newPage();
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/settings/auto`);
  await expect(page.locator('.auto-row')).toHaveCount(1);
  await expect(page.locator('.auto-row').getByLabel('Include subdomains')).toHaveAttribute('aria-disabled', 'true');
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'best-practice']).analyze();
  expect(result.violations.filter(item => item.impact === 'serious' || item.impact === 'critical')).toEqual([]);
});
