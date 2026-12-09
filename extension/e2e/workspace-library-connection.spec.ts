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

test('a translation reaches history and favorites, reopens in the translator, and glossaries export a CSV file', async ({ extContext, extensionId, mock }) => {
  const page = await extContext.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/text`);

  await page.getByRole('textbox', { name: 'Source text' }).fill('Good morning');
  await expect(page.getByText('译:Good morning')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();

  // The saved pages sit under the one entry at the foot of the rail and open from its menu.
  const open = async (name: string) => {
    await page.getByRole('button', { name: 'Mine' }).click();
    await page.getByRole('menuitem', { name }).click();
  };

  await open('History');
  await expect(page.getByText('Good morning').first()).toBeVisible();
  await expect(page.getByText('译:Good morning').first()).toBeVisible();
  const qa = process.env.TAP_TRANSLATE_QA_DIR;
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-history.png') });

  await open('Favorites');
  await expect(page.getByText('Good morning').first()).toBeVisible();
  await page.getByRole('button', { name: 'Open in translator' }).click();
  await expect(page.getByRole('textbox', { name: 'Source text' })).toHaveValue('Good morning');
  await expect(page).toHaveURL(/workspace\.html#\/text$/);

  await open('Styles');
  await expect(page.getByText('Built-in styles')).toBeVisible();
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-styles.png') });

  await open('Glossaries');
  await page.getByRole('button', { name: 'New glossary' }).click();
  await page.getByRole('textbox', { name: /^Name/ }).fill('Product');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByPlaceholder('Source', { exact: true }).fill('Yunyi');
  await page.getByPlaceholder('Required translation').fill('Tap Translate');
  await page.getByRole('button', { name: 'Add term' }).click();
  await expect(page.getByText('Tap Translate')).toBeVisible();
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-glossaries.png') });

  await page.getByRole('button', { name: 'More actions' }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Export CSV' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Product.csv');
  const file = await download.path();
  const { readFile } = await import('node:fs/promises');
  expect(await readFile(file, 'utf8')).toContain('Yunyi,Tap Translate');
  // The typed text and the reopened record each translate once; history, styles and glossaries make no request.
  expect(mock.getRequestCount()).toBe(2);
  expect(errors).toEqual([]);
});
