import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openWorkspaceDb } from '../lib/workspace/db';
import { WorkspaceDataError } from '../lib/workspace/errors';
import { cleanRegions, MAX_GRAPHIC_PAGES, MAX_REGIONS, type Region } from '../lib/workspace/graphics';
import { createWorkspaceStore, type WorkspaceStore } from '../lib/workspace/store';

let counter = 0;
let store: WorkspaceStore;

beforeEach(() => {
  const opened = openWorkspaceDb(`workspace-graphics-test-${++counter}`);
  store = createWorkspaceStore(() => opened);
});

const png = (bytes = 8) => new Blob([new Uint8Array(bytes)], { type: 'image/png' });
const region = (overrides: Partial<Region> = {}): Region => ({ x: 1, y: 2, w: 30, h: 10, src: 'Hello', dst: '你好', ...overrides });
const input = (overrides: Partial<Parameters<WorkspaceStore['graphics']['create']>[0]> = {}) => ({
  title: 'Menu', from: 'en', to: 'zh', single: true, ...overrides,
});

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof WorkspaceDataError) return `${error.code}:${error.field ?? ''}`;
    throw error;
  }
  return 'none';
}

describe('graphic projects', () => {
  it('creates a project and lists the newest first with its page count and cover', async () => {
    const first = await store.graphics.create(input({ title: 'First' }));
    const second = await store.graphics.create(input({ title: 'Second', single: false }));
    const page = await store.graphics.addPage(second.id, { blob: png(), width: 100, height: 50 });
    const list = await store.graphics.list();
    expect(list.total).toBe(2);
    expect(list.items.map((item) => item.title)).toEqual(['Second', 'First']);
    expect(list.items[0]).toMatchObject({ pageCount: 1, coverPageId: page.id });
    expect(list.items[1]).toMatchObject({ pageCount: 0, coverPageId: null });
    expect((await store.graphics.list({ single: true })).items.map((item) => item.id)).toEqual([first.id]);
    expect((await store.graphics.list({ single: false })).items.map((item) => item.id)).toEqual([second.id]);
  });

  it('searches titles and reads the list one page at a time', async () => {
    for (const title of ['Alpha', 'Beta', 'alpine']) await store.graphics.create(input({ title }));
    expect((await store.graphics.list({ q: 'AL' })).items.map((item) => item.title)).toEqual(['alpine', 'Alpha']);
    const second = await store.graphics.list({ page: 2, pageSize: 2 });
    expect(second).toMatchObject({ total: 3, items: [expect.objectContaining({ title: 'Alpha' })] });
  });

  it('rejects an empty or over-long title and unknown languages', async () => {
    expect(await codeOf(store.graphics.create(input({ title: '  ' })))).toBe('invalid:title');
    expect(await codeOf(store.graphics.create(input({ title: 'x'.repeat(101) })))).toBe('invalid:title');
    expect(await codeOf(store.graphics.create(input({ to: 'xx' })))).toBe('invalid:to');
    expect(await codeOf(store.graphics.create(input({ from: 'xx' })))).toBe('invalid:from');
    expect(await codeOf(store.graphics.create(input({ from: 'auto' })))).toBe('none');
  });

  it('stores pages in order with their image and renumbers after a removal', async () => {
    const project = await store.graphics.create(input({ single: false }));
    const [a, b, c] = [
      await store.graphics.addPage(project.id, { blob: png(1), width: 10, height: 10 }),
      await store.graphics.addPage(project.id, { blob: png(2), width: 20, height: 10 }),
      await store.graphics.addPage(project.id, { blob: png(3), width: 30, height: 10 }),
    ];
    expect([a.idx, b.idx, c.idx]).toEqual([0, 1, 2]);
    expect((await store.graphics.image(b.id))?.size).toBe(2);
    await store.graphics.removePage(project.id, a.id);
    const { pages } = await store.graphics.get(project.id);
    expect(pages.map((page) => [page.id, page.idx])).toEqual([[b.id, 0], [c.id, 1]]);
    expect(await store.graphics.image(a.id)).toBeNull();
    expect(await codeOf(store.graphics.removePage(project.id, a.id))).toBe('notFound:page');
  });

  it('refuses images of the wrong type, too large, or with a wrong size', async () => {
    const project = await store.graphics.create(input());
    expect(await codeOf(store.graphics.addPage(project.id, { blob: new Blob(['x'], { type: 'image/gif' }), width: 1, height: 1 }))).toBe('invalid:image');
    expect(await codeOf(store.graphics.addPage(project.id, { blob: png(), width: 0, height: 5 }))).toBe('invalid:size');
    const big = { size: 16 * 1024 * 1024, type: 'image/png' } as Blob;
    expect(await codeOf(store.graphics.addPage(project.id, { blob: big, width: 5, height: 5 }))).toBe('limit:image');
    expect(await codeOf(store.graphics.addPage('missing', { blob: png(), width: 5, height: 5 }))).toBe('notFound:graphic');
  });

  it('caps the pages of one project', async () => {
    const project = await store.graphics.create(input({ single: false }));
    for (let n = 0; n < MAX_GRAPHIC_PAGES; n++) await store.graphics.addPage(project.id, { blob: png(), width: 5, height: 5 });
    expect(await codeOf(store.graphics.addPage(project.id, { blob: png(), width: 5, height: 5 }))).toBe('limit:pages');
  }, 60_000);

  it('saves regions and keeps one history record per finished project', async () => {
    const project = await store.graphics.create(input());
    const page = await store.graphics.addPage(project.id, { blob: png(), width: 100, height: 50 });
    await store.graphics.savePage(project.id, page.id, { regions: [region()], status: 'pending' });
    expect((await store.history.list()).total).toBe(0);
    await store.graphics.savePage(project.id, page.id, { regions: [region(), region({ src: 'Bye', dst: '再见' })], status: 'done' });
    await store.graphics.savePage(project.id, page.id, { regions: [region({ dst: '嗨' })], status: 'done' });
    const history = await store.history.list();
    expect(history.total).toBe(1);
    expect(history.items[0]).toMatchObject({ type: 'image', refId: project.id, src: 'Hello', dst: '嗨', from: 'en', to: 'zh' });
    expect((await store.graphics.get(project.id)).pages[0]).toMatchObject({ status: 'done', regions: [expect.objectContaining({ dst: '嗨' })] });
  });

  it('records a multi-image project as a graphic', async () => {
    const project = await store.graphics.create(input({ single: false }));
    const page = await store.graphics.addPage(project.id, { blob: png(), width: 10, height: 10 });
    await store.graphics.savePage(project.id, page.id, { regions: [region()], status: 'done' });
    expect((await store.history.list()).items[0]).toMatchObject({ type: 'graphic', refId: project.id });
  });

  it('validates what a page saves', async () => {
    const project = await store.graphics.create(input());
    const page = await store.graphics.addPage(project.id, { blob: png(), width: 10, height: 10 });
    expect(await codeOf(store.graphics.savePage(project.id, page.id, { regions: [], status: 'nope' as 'done' }))).toBe('invalid:status');
    expect(await codeOf(store.graphics.savePage(project.id, 'missing', { regions: [], status: 'done' }))).toBe('notFound:page');
    const many = Array.from({ length: MAX_REGIONS + 1 }, () => region());
    expect(await codeOf(store.graphics.savePage(project.id, page.id, { regions: many, status: 'done' }))).toBe('limit:regions');
  });

  it('renames a project and the history record that stands for it', async () => {
    const project = await store.graphics.create(input());
    const page = await store.graphics.addPage(project.id, { blob: png(), width: 10, height: 10 });
    await store.graphics.savePage(project.id, page.id, { regions: [], status: 'done' });
    expect((await store.history.list()).items[0]!.src).toBe('Menu');
    expect((await store.graphics.rename(project.id, 'Dinner')).title).toBe('Dinner');
    expect((await store.history.list()).items[0]!.src).toBe('Dinner');
    expect(await codeOf(store.graphics.rename(project.id, ' '))).toBe('invalid:title');
    expect(await codeOf(store.graphics.rename('missing', 'x'))).toBe('notFound:graphic');
  });

  it('changes the languages of a project', async () => {
    const project = await store.graphics.create(input());
    expect(await store.graphics.setLanguages(project.id, { to: 'ja' })).toMatchObject({ from: 'en', to: 'ja' });
    expect(await codeOf(store.graphics.setLanguages(project.id, { to: 'xx' }))).toBe('invalid:to');
    expect((await store.graphics.get(project.id)).project.to).toBe('ja');
  });

  it('removes a project with its pages, images and history', async () => {
    const project = await store.graphics.create(input());
    const page = await store.graphics.addPage(project.id, { blob: png(), width: 10, height: 10 });
    await store.graphics.savePage(project.id, page.id, { regions: [region()], status: 'done' });
    await store.graphics.remove(project.id);
    expect((await store.graphics.list()).total).toBe(0);
    expect(await store.graphics.image(page.id)).toBeNull();
    expect((await store.history.list()).total).toBe(0);
    expect(await codeOf(store.graphics.get(project.id))).toBe('notFound:graphic');
  });
});

describe('cleanRegions', () => {
  it('makes numbers finite and cuts long texts', () => {
    const [cleaned] = cleanRegions([{ x: Number.NaN, y: 1, w: Infinity, h: 4, src: 'a'.repeat(6000), dst: 5 as unknown as string }]);
    expect(cleaned).toEqual({ x: 0, y: 1, w: 0, h: 4, src: 'a'.repeat(5000), dst: '' });
  });
});
