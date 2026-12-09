import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openWorkspaceDb } from '../lib/workspace/db';
import { WorkspaceDataError } from '../lib/workspace/errors';
import { MAX_GRAPHIC_PAGES, type Region } from '../lib/workspace/graphics';
import { addImagePages, archiveFileName, exportPagesZip, pageFileName, sortByName } from '../lib/workspace/image/pages';
import { createWorkspaceStore, type WorkspaceStore } from '../lib/workspace/store';
import { readZipEntry } from '../lib/workspace/zip';

let counter = 0;
let store: WorkspaceStore;

beforeEach(() => {
  const opened = openWorkspaceDb(`workspace-pages-test-${++counter}`);
  store = createWorkspaceStore(() => opened);
});

const file = (name: string) => new File(['x'], name, { type: 'image/png' });
const prepare = async (source: File) => {
  if (source.name.startsWith('bad')) throw new Error('decode');
  return { blob: new Blob(['x'], { type: 'image/png' }), name: source.name, width: 10, height: 20 };
};
const project = () => store.graphics.create({ title: 'Trip', from: 'en', to: 'zh', single: false });

describe('adding images to a project', () => {
  it('sorts names the way people read numbers', () => {
    expect(sortByName([file('p10.png'), file('p2.png'), file('p1.png')]).map((item) => item.name)).toEqual(['p1.png', 'p2.png', 'p10.png']);
  });

  it('adds the pages in name order and reports progress', async () => {
    const { id } = await project();
    const progress: Array<[number, number]> = [];
    const seen: number[] = [];
    const result = await addImagePages(store, id, [file('b.png'), file('a.png')], {
      prepare, onProgress: (done, total) => progress.push([done, total]), onPage: (page) => seen.push(page.idx),
    });
    expect(result.problems).toEqual([]);
    expect(result.pages.map((page) => page.idx)).toEqual([0, 1]);
    expect(seen).toEqual([0, 1]);
    expect(progress).toEqual([[0, 2], [1, 2], [2, 2]]);
    expect((await store.graphics.get(id)).pages).toHaveLength(2);
  });

  it('skips a file that cannot be added and keeps the others', async () => {
    const { id } = await project();
    const { pages, problems } = await addImagePages(store, id, [file('a.png'), file('bad.png'), file('c.png')], { prepare });
    expect(pages).toHaveLength(2);
    expect(problems.map((problem) => problem.name)).toEqual(['bad.png']);
  });

  it('stops at the page limit and reports every file left over', async () => {
    const { id } = await project();
    for (let i = 0; i < MAX_GRAPHIC_PAGES; i++) await store.graphics.addPage(id, { blob: new Blob(['x'], { type: 'image/png' }), width: 1, height: 1 });
    const { pages, problems } = await addImagePages(store, id, [file('a.png'), file('b.png'), file('c.png')], { prepare });
    expect(pages).toEqual([]);
    expect(problems.map((problem) => problem.name)).toEqual(['a.png', 'b.png', 'c.png']);
    expect(problems.every((problem) => problem.error instanceof WorkspaceDataError && problem.error.code === 'limit')).toBe(true);
  });
});

describe('file names', () => {
  it('numbers pages so they sort in order, in at least three digits', () => {
    expect(pageFileName('Trip.png', 1, 12)).toBe('Trip_002.png');
    expect(pageFileName('a/b:c', 0, 1200)).toBe('a_b_c_0001.png');
    expect(pageFileName('  ', 0, 1)).toBe('images_001.png');
    expect(archiveFileName('Trip.zip', 'zh')).toBe('Trip_zh.zip');
  });
});

describe('exportPagesZip', () => {
  const pngOf = (text: string) => new Blob([text], { type: 'image/png' });

  it('renders each page in turn into one archive, loading one image at a time', async () => {
    const loaded: string[] = [];
    let open = 0;
    let most = 0;
    const regions: Region[] = [{ x: 0, y: 0, w: 1, h: 1, src: 'a', dst: 'b' }];
    const render = vi.fn(async (blob: Blob, _regions: readonly Region[]) => {
      open += 1;
      most = Math.max(most, open);
      const out = pngOf(`png:${await blob.text()}`);
      open -= 1;
      return out;
    });
    const progress: number[] = [];
    const zip = await exportPagesZip('Trip', ['one', 'two'].map((name) => ({ regions, load: async () => { loaded.push(name); return new Blob([name]); } })), render, (done) => progress.push(done));
    const bytes = new Uint8Array(await zip.arrayBuffer());
    expect(new TextDecoder().decode((await readZipEntry(bytes, 'Trip_001.png', 1000))!)).toBe('png:one');
    expect(new TextDecoder().decode((await readZipEntry(bytes, 'Trip_002.png', 1000))!)).toBe('png:two');
    expect(loaded).toEqual(['one', 'two']);
    expect(most).toBe(1);
    expect(render.mock.calls[0]![1]).toBe(regions);
    expect(progress).toEqual([0, 1, 2]);
  });

  it('fails when a page image is gone', async () => {
    await expect(exportPagesZip('Trip', [{ regions: [], load: async () => null }], async () => pngOf('x'))).rejects.toMatchObject({ code: 'notFound' });
  });
});
