import type { BrowserContext, Page } from '@playwright/test';
import { seedSettings } from './helpers/ext-control';
import { extTest as test, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer } from './helpers/mock-server';

const PENDING_KEY = 'tapTranslatePendingImage';

async function pngBase64(page: Page): Promise<string> {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 120;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 400, 120);
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 48px Arial, sans-serif';
    ctx.fillText('Hello world', 20, 80);
    return canvas.toDataURL('image/png');
  });
  return dataUrl.split(',')[1]!;
}

/** What the background does for a click on the image menu item, minus the native menu itself. */
async function stage(page: Page, pending: { url: string; tabId?: number; frameId?: number }): Promise<string> {
  return page.evaluate(async ({ key, value }) => {
    const id = crypto.randomUUID();
    await chrome.storage.session.set({ [key]: { ...value, id, createdAt: Date.now() } });
    return id;
  }, { key: PENDING_KEY, value: pending });
}

async function open(context: BrowserContext, extensionId: string, id: string): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/image?pending=${id}`);
  return page;
}

test('the image menu item is registered next to the selection one', async ({ sw }) => {
  const duplicate = (id: string) => sw.evaluate((menuId) => new Promise<string>((resolve) => {
    chrome.contextMenus.create({ id: menuId, contexts: ['image'] }, () => resolve(chrome.runtime.lastError?.message ?? 'created'));
  }), id);
  expect(await duplicate('tap-translate-translate-image')).toMatch(/duplicate id/i);
  expect(await duplicate('tap-translate-translate-selection')).toMatch(/duplicate id/i);
});

test('an image picked from the menu opens on the image page and starts translating', async ({ extContext, extensionId }) => {
  const mock = await startMockServer();
  try {
    await seedSettings(extContext, extensionId, { apiBase: mock.apiBase, targetLang: 'zh-CN' });
    const helper = await extContext.newPage();
    await helper.goto(`chrome-extension://${extensionId}/workspace.html#/image`);
    const png = Buffer.from(await pngBase64(helper), 'base64');

    // The image's own site allows reading it: loaded straight from its address.
    await extContext.route('https://img.example/open.png', (route) => route.fulfill({
      status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: png,
    }));
    const openId = await stage(helper, { url: 'https://img.example/open.png' });
    const direct = await open(extContext, extensionId, openId);
    await expect(direct.getByRole('button', { name: 'Back' })).toBeVisible();
    await expect(direct.getByText('Download the text recognition model')).toBeVisible();
    await direct.close();

    // A blob: URL made by a page. The extension can read this one itself because the page's host is allowed;
    // reading it from inside the tab (the fallback for hosts that are not) is covered by the unit tests.
    const site = await extContext.newPage();
    await site.goto(mock.apiBase.replace(/\/v1$/, '/'));
    const blobUrl = await site.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      return URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    }, png.toString('base64'));
    const tabId = await helper.evaluate(async (origin) => {
      const [tab] = await chrome.tabs.query({ url: `${origin}/*` });
      return tab!.id!;
    }, new URL(site.url()).origin);
    const inTab = await open(extContext, extensionId, await stage(helper, { url: blobUrl, tabId, frameId: 0 }));
    await expect(inTab.getByRole('button', { name: 'Back' })).toBeVisible();
    await expect(inTab.getByText('Download the text recognition model')).toBeVisible();
    await inTab.close();

    // A site the extension cannot read (a refused cross-origin read fails the same way) needs the user's permission first.
    await extContext.route('https://private.example/locked.png', (route) => route.abort());
    const locked = await open(extContext, extensionId, await stage(helper, { url: 'https://private.example/locked.png', tabId: 999_999 }));
    await expect(locked.getByText('Allow access to this image')).toBeVisible();
    await expect(locked.getByText(/private\.example/)).toBeVisible();
    await expect(locked.getByRole('button', { name: 'Allow access' })).toBeVisible();
    await expect(locked.locator('input[type="file"]')).toHaveCount(1);
  } finally {
    await mock.close();
  }
});

test('an expired or reused menu link opens the plain image page', async ({ extContext, extensionId }) => {
  const helper = await extContext.newPage();
  await helper.goto(`chrome-extension://${extensionId}/workspace.html#/image`);
  const page = await open(extContext, extensionId, 'no-such-staging');
  await expect(page.locator('input[type="file"]')).toHaveCount(1);
  await expect(page.getByText('Allow access to this image')).toHaveCount(0);
});
