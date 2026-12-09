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
vi.mock('../lib/workspace/image/file', async (original) => ({
  ...(await original<typeof import('../lib/workspace/image/file')>()),
  prepareImageFile: vi.fn(async (file: File) => ({ blob: new Blob(['x'], { type: 'image/png' }), name: file.name, width: 400, height: 200 })),
  loadImage: vi.fn(async () => { throw new Error('no decoder'); }),
}));
vi.mock('../lib/workspace/image/pipeline', async (original) => ({ ...(await original<typeof import('../lib/workspace/image/pipeline')>()), translateImage: vi.fn() }));
vi.mock('../lib/workspace/ocr/cache-storage', () => ({ createCacheModelStorage: () => ({}) }));
vi.mock('../lib/workspace/ocr/models', async (original) => ({ ...(await original<typeof import('../lib/workspace/ocr/models')>()), modelsInstalled: vi.fn(async () => true) }));

const translate = vi.mocked(translateImage);
const page = workspacePage();
const settings = { ...settingsWith([provider('a', 'model-a')]), targetLang: 'zh-CN' as const };
const block = (src: string, dst = ''): Region => ({ x: 5, y: 5, w: 100, h: 20, src, dst });

async function seedProject(pageCount = 2) {
  const project = await workspaceStore.graphics.create({ title: 'Trip', from: 'en', to: 'zh', single: false });
  const pages = [];
  for (let i = 0; i < pageCount; i++) {
    pages.push(await workspaceStore.graphics.addPage(project.id, { blob: new Blob(['x'], { type: 'image/png' }), width: 400, height: 200 }));
  }
  return { project, pages };
}

async function chooseFiles(files: File[]) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(async () => {
  stored.settings = settings;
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

describe('image set list', () => {
  it('starts a project from several images and opens it', async () => {
    await page.mount('#/graphic', settings, () => page.contains('No image sets yet'), 'the empty list');
    await chooseFiles([new File(['x'], 'p2.png', { type: 'image/png' }), new File(['x'], 'p1.png', { type: 'image/png' })]);
    await until(() => window.location.hash.startsWith('#/graphic/'), 'the editor');
    const [project] = (await workspaceStore.graphics.list({ single: false })).items;
    expect(project).toMatchObject({ title: 'p1', pageCount: 2, single: false });
    await until(() => page.contains('0/2 pages done'), 'the editor content');
  });

  it('keeps nothing when no image could be added', async () => {
    const { prepareImageFile } = await import('../lib/workspace/image/file');
    vi.mocked(prepareImageFile).mockRejectedValueOnce(new Error('decode'));
    await page.mount('#/graphic', settings, () => page.contains('No image sets yet'), 'the empty list');
    await chooseFiles([new File(['x'], 'broken.png', { type: 'image/png' })]);
    await until(() => page.contains('Some images were not added'), 'the message');
    expect(window.location.hash).toBe('#/graphic');
    expect((await workspaceStore.graphics.list({})).total).toBe(0);
  });
});

describe('image set editor', () => {
  it('translates every page, saves them and lists a history record', async () => {
    const { project } = await seedProject();
    translate.mockImplementation(async (_blob, options) => [block('Hello', `译:${options.to}`)]);
    await page.mount(`#/graphic/${project.id}`, settings, () => page.contains('0/2 pages done'), 'the editor');
    await page.click('Translate all');
    await until(() => page.contains('2/2 pages done'), 'both pages');
    const { pages } = await workspaceStore.graphics.get(project.id);
    expect(pages.map((item) => item.status)).toEqual(['done', 'done']);
    expect(pages[1]!.regions).toEqual([block('Hello', '译:zh')]);
    expect(translate).toHaveBeenCalledTimes(2);
    expect(translate.mock.calls[0]![1]).toMatchObject({ providerId: 'a', modelId: 'model-a', from: 'en', to: 'zh' });
    expect((await workspaceStore.history.list({ type: 'graphic' })).total).toBe(1);
  });

  it('marks a failed page, goes on with the rest and retries only the failed one', async () => {
    const { project, pages } = await seedProject(3);
    let calls = 0;
    translate.mockImplementation(async () => {
      calls += 1;
      if (calls === 2) throw new Error('boom');
      if (calls === 3) throw new NoTextError();
      return [block('Hello', '你好')];
    });
    await page.mount(`#/graphic/${project.id}`, settings, () => page.contains('0/3 pages done'), 'the editor');
    await page.click('Translate all');
    await until(() => page.contains('2/3 pages done'), 'the run');
    const first = (await workspaceStore.graphics.get(project.id)).pages;
    expect(first.map((item) => item.status)).toEqual(['done', 'failed', 'done']);
    expect(first[2]!.regions).toEqual([]);
    expect(first[0]!.id).toBe(pages[0]!.id);

    translate.mockReset();
    translate.mockResolvedValue([block('Again', '再次')]);
    await page.click('More actions');
    await page.click('Retry failed pages (1)');
    await until(() => page.contains('3/3 pages done'), 'the retry');
    expect(translate).toHaveBeenCalledTimes(1);
    expect((await workspaceStore.graphics.get(project.id)).pages[1]).toMatchObject({ status: 'done', regions: [block('Again', '再次')] });
  });

  it('shows the blocks of the chosen page and saves an edit to a translation', async () => {
    const { project, pages } = await seedProject();
    await workspaceStore.graphics.savePage(project.id, pages[1]!.id, { regions: [block('Menu', '菜单')], status: 'done' });
    await page.mount(`#/graphic/${project.id}`, settings, () => page.contains('1/2 pages done'), 'the editor');
    const second = [...document.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.startsWith('Page 2'))!;
    await act(async () => {
      second.click();
    });
    await until(() => page.contains('Text blocks (1)'), 'the second page');
    const field = page.field('Translation')!;
    await page.type(field, '食单');
    let saved = '';
    for (let attempt = 0; attempt < 100 && saved !== '食单'; attempt++) {
      await flush(50);
      saved = (await workspaceStore.graphics.get(project.id)).pages[1]!.regions[0]!.dst;
    }
    expect(saved).toBe('食单');
  });

  it('deletes a page after confirmation', async () => {
    const { project } = await seedProject();
    await page.mount(`#/graphic/${project.id}`, settings, () => page.contains('0/2 pages done'), 'the editor');
    await page.click('More actions');
    await page.click('Delete this page');
    await until(() => page.contains('Delete this page?'), 'the confirmation');
    await page.clickInDialog('Delete');
    await until(() => page.contains('0/1 pages done'), 'the deletion');
    expect((await workspaceStore.graphics.get(project.id)).pages).toHaveLength(1);
  });

  it('goes back to the list when the project is missing', async () => {
    await page.mount('#/graphic/missing', settings, () => window.location.hash === '#/graphic', 'the redirect');
    await until(() => page.contains('No image sets yet'), 'the list');
  });
});
