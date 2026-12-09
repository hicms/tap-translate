import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { seedSettings } from './helpers/ext-control';
import { extTest, expectExt as expect } from './helpers/ext-fixture';
import { startMockServer, type MockServer } from './helpers/mock-server';
import { makeScanPdf } from '../tests/helpers/make-scan-pdf';

const MODEL_DIR = process.env.TAP_TRANSLATE_OCR_MODEL_DIR ?? path.resolve(process.cwd(), '../../tap-desktop/crates/core/assets/ppocr');

const test = extTest.extend<{ mock: MockServer }>({
  mock: async ({ extContext, extensionId }, use) => {
    const mock = await startMockServer();
    try {
      await seedSettings(extContext, extensionId, { apiBase: mock.apiBase, targetLang: 'zh-CN' });
      await use(mock);
    } finally {
      await mock.close();
    }
  },
});

// The recognition model is served from disk in place of huggingface.co; the real size and SHA-256 checks still apply.
test('images, image sets and scanned PDFs are read by the in-browser model and translated', async ({ extContext, extensionId, mock }) => {
  test.setTimeout(180_000);
  const files: Record<string, string> = { 'PP-OCRv6_small_det_onnx': 'det.onnx', 'PP-OCRv6_small_rec_onnx': 'rec.onnx' };
  let modelRequests = 0;
  await extContext.route('https://huggingface.co/**', async (route) => {
    const name = Object.entries(files).find(([repo]) => route.request().url().includes(repo))?.[1];
    if (!name) return route.abort();
    modelRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: await readFile(path.join(MODEL_DIR, name)),
    });
  });

  const page = await extContext.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`chrome-extension://${extensionId}/workspace.html#/image`);

  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 260;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 900, 260);
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 72px Arial, sans-serif';
    ctx.fillText('Hello world', 60, 150);
    return canvas.toDataURL('image/png');
  });
  await page.locator('input[type="file"]').setInputFiles({
    name: 'sign.png',
    mimeType: 'image/png',
    buffer: Buffer.from(dataUrl.split(',')[1], 'base64'),
  });
  await page.getByRole('button', { name: 'Start translating' }).click();

  await expect(page.getByText('Download the text recognition model')).toBeVisible();
  await page.getByRole('button', { name: 'Download', exact: true }).click();

  await expect(page.getByText(/译:/).first()).toBeVisible({ timeout: 120_000 });
  expect(modelRequests).toBe(2);
  expect(mock.getRequestCount()).toBeGreaterThan(0);
  const qa = process.env.TAP_TRANSLATE_QA_DIR;
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-image.png') });

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download translated image' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('sign_zh.png');
  expect((await readFile(await download.path())).subarray(1, 4).toString()).toBe('PNG');

  // The model is now cached: a second image needs no new download.
  await page.getByRole('button', { name: 'Choose another image' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'again.png',
    mimeType: 'image/png',
    buffer: Buffer.from(dataUrl.split(',')[1], 'base64'),
  });
  await page.getByRole('button', { name: 'Start translating' }).click();
  await expect(page.getByText(/译:/).first()).toBeVisible({ timeout: 60_000 });
  expect(modelRequests).toBe(2);

  // An image set: two pages read and translated in turn, then downloaded together.
  await page.getByRole('link', { name: 'Image sets' }).click();
  const png = Buffer.from(dataUrl.split(',')[1], 'base64');
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'trip2.png', mimeType: 'image/png', buffer: png },
    { name: 'trip1.png', mimeType: 'image/png', buffer: png },
  ]);
  await expect(page.getByText('0/2 pages done')).toBeVisible();
  await page.getByRole('button', { name: 'Translate all' }).click();
  await expect(page.getByText('2/2 pages done')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(/译:/).first()).toBeVisible();
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-graphic.png') });

  await page.getByRole('button', { name: 'Download' }).click();
  const archiving = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'All pages (ZIP)' }).click();
  const archive = await archiving;
  expect(archive.suggestedFilename()).toBe('trip1_zh.zip');
  const bytes = await readFile(await archive.path());
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  expect(bytes.includes('trip1_001.png')).toBe(true);
  expect(bytes.includes('trip1_002.png')).toBe(true);

  // A scanned PDF has no text layer: its page is drawn by pdf.js and read by the same model.
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 260;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 900, 260);
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 72px Arial, sans-serif';
    ctx.fillText('Hello world', 60, 150);
    return canvas.toDataURL('image/jpeg', 0.95);
  });
  await page.getByRole('link', { name: 'Docs' }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'scan.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(makeScanPdf(Buffer.from(jpeg.split(',')[1], 'base64'), 900, 260)),
  });
  await page.getByRole('button', { name: 'Read with text recognition' }).click();
  await expect(page.getByText('Paragraphs: 1')).toBeVisible({ timeout: 90_000 });
  if (qa) await page.screenshot({ path: path.join(qa, 'workspace-doc-scan.png') });
  await page.getByRole('button', { name: 'Start translating' }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open', exact: true }).first().click();
  await expect(page.getByText('译:Hello world')).toBeVisible();
  expect(modelRequests).toBe(2);
  expect(errors).toEqual([]);
});
