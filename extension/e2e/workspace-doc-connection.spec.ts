import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { seedSettings } from './helpers/ext-control';
import { extTest, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer, type MockServer } from './helpers/mock-server';
import { makePdf } from '../tests/helpers/make-pdf';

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

test('a document and a subtitle file are translated in the page, read, edited and downloaded', async ({ extContext, extensionId, mock }) => {
  const page = await extContext.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/doc`);
  const qa = process.env.TAP_TRANSLATE_QA_DIR;

  // pdf.js runs in its own worker here, which the unit tests cannot cover.
  await page.locator('input[type="file"]').setInputFiles({
    name: 'paper.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(makePdf([[{ text: 'Hello from a PDF.', x: 72, y: 700 }], [{ text: 'Second page.', x: 72, y: 700 }]])),
  });
  await expect(page.getByText('Paragraphs: 2')).toBeVisible();
  await page.getByRole('button', { name: 'Choose another file' }).click();

  await page.locator('input[type="file"]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Good morning.\n\nSee you soon.'),
  });
  await expect(page.getByText('Paragraphs: 2')).toBeVisible();
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-doc-options.png') });
  await page.getByRole('button', { name: 'Start translating' }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-doc-list.png') });

  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText('译:Good morning.')).toBeVisible();
  await expect(page.getByText('译:See you soon.')).toBeVisible();
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-reader.png') });

  await page.getByRole('button', { name: 'Edit translation' }).first().click();
  await page.getByRole('textbox', { name: 'Edit translation' }).fill('Edited line');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Edited line')).toBeVisible();

  await page.getByRole('button', { name: 'Download' }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'TXT' }).first().click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('notes-translated.txt');
  expect(await readFile(await download.path(), 'utf8')).toContain('Edited line');

  await page.getByRole('link', { name: 'Subtitles' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'clip.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nBye\n'),
  });
  await page.getByRole('button', { name: 'Start translating' }).click();
  await expect(page.getByText('译:Hello')).toBeVisible();
  await expect(page.getByText('译:Bye')).toBeVisible();
  await expect(page.getByText('00:00:01,000 --> 00:00:02,000')).toBeVisible();
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-subtitle.png') });
  // One request per paragraph or cue; the edit, the reader and the downloads make none.
  expect(mock.getRequestCount()).toBe(4);
  expect(errors).toEqual([]);
});
