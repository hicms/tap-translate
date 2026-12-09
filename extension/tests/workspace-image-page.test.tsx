// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoTextError } from '../lib/workspace/image/errors';
import { translateImage } from '../lib/workspace/image/pipeline';
import type { Region } from '../lib/workspace/graphics';
import { workspaceStore } from '../lib/workspace/store';
import { flush, provider, settingsWith, stubChrome, until, workspacePage } from './helpers/workspace-page';

const stored = vi.hoisted(() => ({ settings: null as unknown }));
vi.mock('../lib/settings/storage', async (original) => ({ ...(await original<typeof import('../lib/settings/storage')>()), getSettings: vi.fn(async () => stored.settings) }));
vi.mock('../lib/workspace/client', () => ({ translateInWorkspace: vi.fn(), explainInWorkspace: vi.fn() }));
// jsdom has no image decoding or canvas: the viewer then shows its "could not be shown" state.
vi.mock('../lib/workspace/image/file', async (original) => ({
  ...(await original<typeof import('../lib/workspace/image/file')>()),
  prepareImageFile: vi.fn(async (file: File) => ({ blob: file, name: file.name, width: 400, height: 200 })),
  loadImage: vi.fn(async () => { throw new Error('no decoder'); }),
}));
vi.mock('../lib/workspace/image/pipeline', async (original) => ({ ...(await original<typeof import('../lib/workspace/image/pipeline')>()), translateImage: vi.fn() }));
vi.mock('../lib/workspace/ocr/cache-storage', () => ({ createCacheModelStorage: () => ({}) }));
const installed = vi.hoisted(() => ({ value: true }));
vi.mock('../lib/workspace/ocr/models', async (original) => ({
  ...(await original<typeof import('../lib/workspace/ocr/models')>()),
  modelsInstalled: vi.fn(async () => installed.value),
}));

const translate = vi.mocked(translateImage);
const page = workspacePage();
const settings = { ...settingsWith([provider('a', 'model-a')]), targetLang: 'zh-CN' as const };
const found: Region[] = [{ x: 10, y: 20, w: 200, h: 40, src: 'Hello world', dst: '你好,世界' }];

File.prototype.arrayBuffer ??= function arrayBuffer(this: File) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(this);
  });
};

async function chooseFile(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(async () => {
  stored.settings = settings;
  installed.value = true;
  localStorage.clear();
  translate.mockReset();
  stubChrome();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  await workspaceStore.history.clear();
  for (const project of (await workspaceStore.graphics.list({ pageSize: 100 })).items) await workspaceStore.graphics.remove(project.id);
});

afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
});

describe('image page', () => {
  it('shows an empty list and the picker', async () => {
    await page.mount('#/image', settings, () => page.contains('No translated images yet'), 'the empty list');
    expect(page.contains('Click to choose an image')).toBe(true);
  });

  it('reads and translates a chosen image, saves it and lists it', async () => {
    translate.mockResolvedValue(found);
    await page.mount('#/image', settings, () => page.contains('No translated images yet'), 'the empty list');
    await chooseFile(new File(['x'], 'sign.png', { type: 'image/png' }));
    await until(() => page.contains('Start translating') && page.contains('Choose another image'), 'the workbench');
    await page.click('Start translating');

    await until(() => page.contains('Download translated image'), 'the finished image');
    const [project] = (await workspaceStore.graphics.list({ single: true })).items;
    expect(project).toMatchObject({ title: 'sign', from: 'auto', to: 'zh' });
    const { pages } = await workspaceStore.graphics.get(project!.id);
    expect(pages[0]).toMatchObject({ status: 'done', regions: found });
    expect(translate.mock.calls[0]![1]).toMatchObject({ providerId: 'a', modelId: 'model-a', to: 'zh' });
    expect((await workspaceStore.history.list({ type: 'image' })).total).toBe(1);
    expect(page.contains('你好,世界')).toBe(true);
  });

  it('says so when the image has no text and keeps nothing', async () => {
    translate.mockRejectedValue(new NoTextError());
    await page.mount('#/image', settings, () => page.contains('No translated images yet'), 'the empty list');
    await chooseFile(new File(['x'], 'blank.png', { type: 'image/png' }));
    await until(() => page.contains('Start translating'), 'the workbench');
    await page.click('Start translating');
    await until(() => page.contains('No text was found'), 'the message');
    expect((await workspaceStore.graphics.list({})).total).toBe(0);
  });

  it('asks before downloading the model, and stops when the question is dismissed', async () => {
    installed.value = false;
    translate.mockResolvedValue(found);
    await page.mount('#/image', settings, () => page.contains('No translated images yet'), 'the empty list');
    await chooseFile(new File(['x'], 'sign.png', { type: 'image/png' }));
    await until(() => page.contains('Start translating'), 'the workbench');
    await page.click('Start translating');
    await until(() => page.contains('Download the text recognition model'), 'the question');
    await page.clickInDialog('Cancel');
    await until(() => !page.contains('Reading text'), 'the idle page');
    expect(translate).not.toHaveBeenCalled();
    expect((await workspaceStore.graphics.list({})).total).toBe(0);
  });

  it('opens a saved image and keeps edits to its blocks', async () => {
    const project = await workspaceStore.graphics.create({ title: 'Menu', from: 'en', to: 'zh', single: true });
    const added = await workspaceStore.graphics.addPage(project.id, { blob: new Blob(['x'], { type: 'image/png' }), width: 400, height: 200 });
    await workspaceStore.graphics.savePage(project.id, added.id, { regions: found, status: 'done' });
    await page.mount(`#/image/${project.id}`, settings, () => page.contains('你好,世界'), 'the saved blocks');
    expect(page.contains('Download translated image')).toBe(true);

    await page.click('Delete this block');
    await until(() => page.contains('No text blocks were found'), 'the empty block list');
    // The edit is saved a moment after the last change.
    let saved = found;
    for (let attempt = 0; attempt < 100 && saved.length > 0; attempt++) {
      await flush(50);
      saved = (await workspaceStore.graphics.get(project.id)).pages[0]!.regions;
    }
    expect(saved).toEqual([]);
  });

  it('goes back to the list when a saved image is missing', async () => {
    await page.mount('#/image/missing', settings, () => window.location.hash === '#/image', 'the redirect');
    await until(() => page.contains('No translated images yet'), 'the list');
  });
});
