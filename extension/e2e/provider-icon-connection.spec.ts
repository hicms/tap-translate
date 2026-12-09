import path from 'node:path';
import type { Page } from '@playwright/test';
import { optionsLocale } from './helpers/options-ui';
import { extTest as test, expectExt as expect } from './helpers/ext-fixture';

const card = (page: Page) => page.locator('[data-service-model]').first();
const storedIcon = (page: Page) => page.evaluate(async () => {
  const stored = await chrome.storage.local.get('providers');
  return (stored.providers[0] as { icon?: string }).icon;
});

async function open(page: Page, extensionId: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/settings/connection`);
  await optionsLocale(page, 'en');
  await expect(page.locator('[data-service-model]')).toHaveCount(1);
}

async function save(page: Page): Promise<void> {
  await page.evaluate(() => { chrome.permissions.request = async () => true; });
  await page.locator('#saveBtn').click();
  await expect(page.locator('#saveStatus')).toHaveText(/Saved/i);
}

test.describe('provider icon', () => {
  test('the basic settings dialog searches, picks, resets and persists an icon', async ({ extContext, extensionId }) => {
    const page = await extContext.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await open(page, extensionId);
    const qa = process.env.TAP_TRANSLATE_QA_DIR;
    const shot = async (name: string) => { if (qa) await page.screenshot({ path: path.join(qa, `icon-${name}.png`), animations: 'disabled' }); };

    await expect(card(page).locator('.service-avatar .provider-icon')).toBeVisible();
    await expect(page.locator('#providerIcon')).toContainText('Automatic');
    await shot('01-before');

    await page.locator('#chooseIconBtn').click();
    await expect(page.locator('#iconPickerDialog')).toBeVisible();
    expect(await page.locator('#iconPickerDialog [data-icon-id]').count()).toBeGreaterThan(300);
    await shot('02-dialog');

    await page.locator('#iconSearch input').fill('  DeepSeek ');
    const found = page.locator('#iconPickerDialog [data-icon-id]:not([data-icon-id=""])');
    await expect(found.first()).toHaveAttribute('data-icon-id', 'deepseek');
    expect(await found.count()).toBeLessThan(6);
    await shot('03-search');

    await page.locator('#iconSearch input').fill('zzzzqqqq');
    await expect(found).toHaveCount(0);
    await expect(page.locator('#iconNoResults')).toBeVisible();
    await expect(page.locator('#iconNoResults')).toContainText('No matching icons');

    await page.locator('#iconSearch input').fill('deepseek');
    await page.locator('[data-icon-id="deepseek"]').click();
    await expect(page.locator('#iconPickerDialog')).toBeHidden();
    const avatar = card(page).locator('.service-avatar img');
    await expect(avatar).toHaveAttribute('src', 'icons/lobe/deepseek.svg');
    expect(await avatar.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    await expect(page.locator('#providerIcon')).toContainText('DeepSeek');
    await expect(page.locator('#currentProviderIcon')).toHaveAttribute('src', 'icons/lobe/deepseek.svg');

    await page.locator('#chooseIconBtn').click();
    await expect(page.locator('#iconSearch input')).toHaveValue('');
    await expect(page.locator('[data-icon-id="deepseek"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#iconSearch input').fill('openai');
    await page.locator('[data-icon-id="openai"]').click();
    const mono = card(page).locator('.service-avatar .provider-icon.is-mono');
    await expect(mono).toBeVisible();
    await expect(mono).toHaveCSS('background-color', await mono.evaluate((element) => getComputedStyle(element).color));
    await shot('04-mono');

    expect(await storedIcon(page)).toBeUndefined();
    await save(page);
    expect(await storedIcon(page)).toBe('openai');
    await page.reload();
    await expect(card(page).locator('.service-avatar .provider-icon.is-mono')).toBeVisible();
    await expect(page.locator('#providerIcon')).toContainText('OpenAI');

    await page.locator('#chooseIconBtn').click();
    await page.locator('[data-icon-id=""]').click();
    await expect(page.locator('#providerIcon')).toContainText('Automatic');
    await expect(card(page).locator('.service-avatar img')).toHaveAttribute('src', /icons\/providers\//);
    await save(page);
    expect(await storedIcon(page)).toBeUndefined();
    expect(errors).toEqual([]);
  });

  test('cards fit a phone-width list and keep the default badge visible', async ({ extContext, extensionId }) => {
    const page = await extContext.newPage();
    await open(page, extensionId);
    await page.locator('#addModelBtn').click();
    await page.locator('#addProviderBtn').click();
    await page.locator('#confirmProviderBtn').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#serviceEditor .workspace-back').click();
    const cards = page.locator('[data-service-model]');
    await expect(cards).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator('.service-group')).toHaveCount(2);
    await expect(page.locator('[data-service-model] .service-default-badge')).toHaveCount(1);
    const qa = process.env.TAP_TRANSLATE_QA_DIR;
    if (qa) await page.screenshot({ path: path.join(qa, 'icon-05-mobile-list.png'), animations: 'disabled' });
  });
});
