import path from 'node:path';
import { seedSettings } from './helpers/ext-control';
import { extTest, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer, type MockServer } from './helpers/mock-server';

const test = extTest.extend<{ mock: MockServer }>({
  mock: async ({ extContext, extensionId }, use) => {
    const mock = await startMockServer();
    try {
      await seedSettings(extContext, extensionId, { apiBase: mock.apiBase, targetLang: 'en' });
      await use(mock);
    } finally {
      await mock.close();
    }
  },
});

test('the text page streams a translation from the background, keeps history and favorites', async ({ extContext, extensionId, mock }) => {
  const page = await extContext.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/text`);

  const source = page.getByRole('textbox', { name: 'Source text' });
  await source.fill('Good morning');
  await expect(page.getByText('译:Good morning')).toBeVisible();
  expect(mock.getRequestCount()).toBe(1);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();

  // A reload reads the saved choices back and the stored records survive it.
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Source text' })).toBeVisible();
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('tap-translate-workspace');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const count = (name: string) => new Promise<number>((resolve, reject) => {
      const request = db.transaction(name).objectStore(name).count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return { history: await count('history'), favorites: await count('favorites') };
  });
  expect(stored).toEqual({ history: 1, favorites: 1 });
  expect(errors).toEqual([]);
  if (process.env.TAP_TRANSLATE_QA_DIR) {
    await source.fill('Good morning');
    await expect(page.getByText('译:Good morning')).toBeVisible();
    await page.screenshot({ path: path.join(process.env.TAP_TRANSLATE_QA_DIR, 'workspace-text.png') });
  }
});
