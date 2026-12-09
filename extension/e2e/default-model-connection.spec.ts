import type { Page } from '@playwright/test';
import { optionsLocale, advancedSettings, chooseModel } from './helpers/options-ui';
import { extTest as test, expectExt as expect } from './helpers/ext-fixture';

const items = (page: Page) => page.locator('[data-service-model]');
const badges = (page: Page) => page.locator('[data-service-model] .service-default-badge');
const defaultModel = (page: Page) => page.evaluate(async () => {
  const stored = await chrome.storage.local.get(['providers', 'activeProviderId']);
  const provider = stored.providers.find((item: { id: string }) => item.id === stored.activeProviderId);
  return { providerId: stored.activeProviderId as string, modelId: provider.activeModelId as string };
});

async function open(page: Page, extensionId: string): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/settings/connection`);
  await optionsLocale(page, 'en');
  await expect(items(page)).toHaveCount(1);
}

test.describe('default model', () => {
  test('only the checkbox in basic settings changes the default; selecting and adding never do', async ({ extContext, extensionId }) => {
    const page = await extContext.newPage();
    await open(page, extensionId);
    const original = await defaultModel(page);
    await expect(badges(page)).toHaveCount(1);
    await expect(items(page).first().locator('.service-default-badge')).toBeVisible();
    await expect(page.locator('#useModel input')).toBeChecked();

    await page.locator('#addModelBtn').click();
    await expect(items(page)).toHaveCount(2);
    await expect(page.locator('#useModel input')).not.toBeChecked();
    await expect(items(page).first().locator('.service-default-badge')).toBeVisible();
    await expect(items(page).last().locator('.service-default-badge')).toHaveCount(0);

    await chooseModel(page, 0);
    await chooseModel(page, 1);
    await expect(items(page).last()).toHaveAttribute('aria-pressed', 'true');
    await expect(items(page).first().locator('.service-default-badge')).toBeVisible();
    await expect(items(page).last().locator('.service-default-badge')).toHaveCount(0);

    await page.locator('#useModel input').check();
    await expect(items(page).last().locator('.service-default-badge')).toBeVisible();
    await expect(items(page).first().locator('.service-default-badge')).toHaveCount(0);
    await expect(badges(page)).toHaveCount(1);
    await expect(page.locator('#useModel')).toContainText('To change it, tick this option on another model');

    await page.locator('#useModel input').uncheck({ force: true }).catch(() => undefined);
    await expect(page.locator('#useModel input')).toBeChecked();
    await expect(badges(page)).toHaveCount(1);

    expect(await defaultModel(page)).toEqual(original);
    await page.evaluate(() => { chrome.permissions.request = async () => true; });
    await page.locator('#saveBtn').click();
    await expect(page.locator('#saveStatus')).toHaveText(/Saved/i);
    const saved = await defaultModel(page);
    expect(saved.providerId).toBe(original.providerId);
    expect(saved.modelId).not.toBe(original.modelId);

    await page.reload();
    await expect(items(page)).toHaveCount(2);
    await expect(items(page).last().locator('.service-default-badge')).toBeVisible();
    await expect(page.locator('#useModel input')).toBeChecked();
  });

  test('saving after adding a model or a service leaves the default alone', async ({ extContext, extensionId }) => {
    const page = await extContext.newPage();
    await open(page, extensionId);
    const original = await defaultModel(page);
    await page.locator('#addModelBtn').click();
    await page.locator('#addProviderBtn').click();
    await page.locator('#providerPicker [data-provider-id="minimax"]').click();
    await page.locator('#confirmProviderBtn').click();
    await expect(items(page)).toHaveCount(3);
    await chooseModel(page, 1);
    await expect(badges(page)).toHaveCount(1);
    await expect(items(page).first().locator('.service-default-badge')).toBeVisible();
    await page.evaluate(() => { chrome.permissions.request = async () => true; });
    await page.locator('#apiKey input').fill('secret-for-new-service');
    await chooseModel(page, 0);
    await page.locator('#saveBtn').click();
    await expect(page.locator('#saveStatus')).toHaveText(/Saved/i);
    expect(await defaultModel(page)).toEqual(original);
    await page.reload();
    await expect(items(page).first().locator('.service-default-badge')).toBeVisible();
    await expect(badges(page)).toHaveCount(1);
  });

  test('provider name, connection mode and API base live in basic settings, not advanced', async ({ extContext, extensionId }) => {
    const page = await extContext.newPage();
    await open(page, extensionId);
    for (const selector of ['#providerName input', '#connectionMode', '#apiBase input', '#apiKey input', '#model input', '#useModel']) {
      await expect(page.locator(selector)).toBeVisible();
      expect(await page.locator(selector).evaluate(element => element.closest<HTMLElement>('[data-editor-panel]')?.dataset.editorPanel)).toBe('basic');
    }
    await advancedSettings(page);
    await expect(page.locator('#providerName')).toBeHidden();
    await expect(page.locator('#apiBase')).toBeHidden();
    await expect(page.locator('#rememberApiKey')).toBeVisible();
    await page.locator('#serviceEditor [data-editor-tab="basic"]').click();

    await page.locator('#addProviderBtn').click();
    await page.locator('#providerPicker [data-provider-id="custom"]').click();
    await page.locator('#confirmProviderBtn').click();
    await expect(page.locator('#apiBase input')).toBeVisible();
    await expect(page.locator('#apiBase input')).toBeFocused();
    await expect(badges(page)).toHaveCount(1);
  });
});
