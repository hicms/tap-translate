// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocParseError } from '../lib/workspace/doc-model';
import { parseDocument } from '../lib/workspace/doc-parse';
import { readScannedPdf } from '../lib/workspace/doc-pdf-scan';
import { provider, settingsWith, stubChrome, until, workspacePage } from './helpers/workspace-page';

const stored = vi.hoisted(() => ({ settings: null as unknown }));
vi.mock('../lib/settings/storage', async (original) => ({ ...(await original<typeof import('../lib/settings/storage')>()), getSettings: vi.fn(async () => stored.settings) }));
vi.mock('../lib/workspace/client', () => ({ translateInWorkspace: vi.fn(), explainInWorkspace: vi.fn() }));
vi.mock('../lib/workspace/doc-parse', async (original) => ({ ...(await original<typeof import('../lib/workspace/doc-parse')>()), parseDocument: vi.fn() }));
vi.mock('../lib/workspace/doc-pdf-scan', () => ({ readScannedPdf: vi.fn() }));
vi.mock('../lib/workspace/ocr/cache-storage', () => ({ createCacheModelStorage: () => ({}) }));
const installed = vi.hoisted(() => ({ value: true }));
vi.mock('../lib/workspace/ocr/models', async (original) => ({ ...(await original<typeof import('../lib/workspace/ocr/models')>()), modelsInstalled: vi.fn(async () => installed.value) }));

const parse = vi.mocked(parseDocument);
const scan = vi.mocked(readScannedPdf);
const page = workspacePage();
const settings = { ...settingsWith([provider('a', 'model-a')]), targetLang: 'zh-CN' as const };

File.prototype.arrayBuffer ??= function arrayBuffer(this: File) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(this);
  });
};

async function choosePdf() {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' })], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  stored.settings = settings;
  installed.value = true;
  localStorage.clear();
  parse.mockReset();
  parse.mockRejectedValue(new DocParseError('noText'));
  scan.mockReset();
  stubChrome();
});

afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
});

describe('scanned PDF', () => {
  it('offers text recognition for a PDF without a text layer and goes on with what it reads', async () => {
    scan.mockImplementation(async (_bytes, options) => {
      options?.onProgress?.(1, 2);
      return [{ src: 'First block.' }, { src: 'Second block.' }];
    });
    await page.mount('#/doc', settings, () => page.contains('Click to choose a file'), 'the upload area');
    await choosePdf();
    await until(() => page.contains('Read with text recognition') && page.contains('scan.pdf'), 'the offer');
    expect(page.contains('no text layer')).toBe(false);
    await page.click('Read with text recognition');
    await until(() => page.contains('Paragraphs: 2'), 'the parsed summary');
    expect(scan).toHaveBeenCalledTimes(1);
    expect(scan.mock.calls[0]![1]).toMatchObject({ from: 'auto' });
    expect(page.contains('Start translating')).toBe(true);
  });

  it('shows the problem when the pages hold no text, and goes back to the upload area', async () => {
    scan.mockRejectedValue(new DocParseError('noText'));
    await page.mount('#/doc', settings, () => page.contains('Click to choose a file'), 'the upload area');
    await choosePdf();
    await until(() => page.contains('Read with text recognition'), 'the offer');
    await page.click('Read with text recognition');
    await until(() => page.contains('No text was found on the pages of this PDF.'), 'the message');
    expect(page.contains('Click to choose a file')).toBe(true);
  });

  it('returns to the upload area when the offer is declined', async () => {
    await page.mount('#/doc', settings, () => page.contains('Click to choose a file'), 'the upload area');
    await choosePdf();
    await until(() => page.contains('Read with text recognition'), 'the offer');
    await page.click('Choose another file');
    await until(() => page.contains('Click to choose a file'), 'the upload area');
    expect(scan).not.toHaveBeenCalled();
  });

  it('asks before downloading the model and reads nothing when that is declined', async () => {
    installed.value = false;
    await page.mount('#/doc', settings, () => page.contains('Click to choose a file'), 'the upload area');
    await choosePdf();
    await until(() => page.contains('Read with text recognition'), 'the offer');
    await page.click('Read with text recognition');
    await until(() => page.contains('Download the text recognition model'), 'the question');
    await page.clickInDialog('Cancel');
    await until(() => page.contains('Read with text recognition'), 'the offer again');
    expect(scan).not.toHaveBeenCalled();
  });
});
