import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseCsv } from '../lib/workspace/csv';
import { openWorkspaceDb } from '../lib/workspace/db';
import { WorkspaceDataError } from '../lib/workspace/errors';
import { HISTORY_LIMIT } from '../lib/workspace/history';
import { MAX_CUSTOM_STYLES } from '../lib/workspace/styles';
import { createWorkspaceStore, type WorkspaceStore } from '../lib/workspace/store';

let counter = 0;
let store: WorkspaceStore;

beforeEach(() => {
  const opened = openWorkspaceDb(`workspace-store-test-${++counter}`);
  store = createWorkspaceStore(() => opened);
});

const record = (n: number, type: 'text' | 'doc' = 'text') => ({
  type, src: `source ${n}`, dst: `target ${n}`, from: 'en', to: 'zh', model: 'Provider · model',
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

describe('history', () => {
  it('lists newest first, filters by type and search, and pages', async () => {
    for (let n = 1; n <= 5; n++) await store.history.add(record(n, n % 2 ? 'text' : 'doc'));
    expect((await store.history.list()).items.map((item) => item.src)).toEqual([5, 4, 3, 2, 1].map((n) => `source ${n}`));
    expect((await store.history.list({ type: 'doc' })).items.map((item) => item.src)).toEqual(['source 4', 'source 2']);
    expect((await store.history.list({ q: 'TARGET 3' })).total).toBe(1);
    const second = await store.history.list({ page: 2, pageSize: 2 });
    expect(second.items.map((item) => item.src)).toEqual(['source 3', 'source 2']);
    expect(second.total).toBe(5);
  });

  it('removes one record, records of a reference, and everything', async () => {
    const a = await store.history.add(record(1));
    await store.history.add({ ...record(2), refId: 'doc-1' });
    await store.history.add({ ...record(3), refId: 'doc-1' });
    await store.history.remove(a.id);
    expect((await store.history.list()).total).toBe(2);
    await store.history.removeByRef('doc-1');
    expect((await store.history.list()).total).toBe(0);
    await store.history.add(record(4));
    await store.history.clear();
    expect((await store.history.list()).total).toBe(0);
  });

  it('keeps only the newest records beyond the limit', async () => {
    for (let n = 0; n < HISTORY_LIMIT + 3; n++) await store.history.add(record(n));
    const all = await store.history.list({ pageSize: 100, page: 1 });
    expect(all.total).toBe(HISTORY_LIMIT);
    expect(all.items[0]!.src).toBe(`source ${HISTORY_LIMIT + 2}`);
    expect((await store.history.list({ q: 'source 0', pageSize: 100 })).items.map((item) => item.src)).not.toContain('source 0');
  }, 60_000);
});

describe('favorites', () => {
  const favorite = { src: 'hello', dst: '你好', from: 'en', to: 'zh' };

  it('stores one favorite per translation and removes it', async () => {
    const first = await store.favorites.add(favorite);
    expect((await store.favorites.add(favorite)).id).toBe(first.id);
    await store.favorites.add({ ...favorite, dst: '您好' });
    expect((await store.favorites.list()).total).toBe(2);
    await store.favorites.remove(first.id);
    expect((await store.favorites.list({ q: '你好' })).total).toBe(0);
    expect(await codeOf(store.favorites.remove(first.id))).toBe('notFound:favorite');
  });

  it('rejects unknown languages and empty text', async () => {
    expect(await codeOf(store.favorites.add({ ...favorite, to: 'xx' }))).toBe('invalid:language');
    expect(await codeOf(store.favorites.add({ ...favorite, src: '  ' }))).toBe('invalid:src');
  });
});

describe('styles', () => {
  it('lists built-in styles first and resolves their prompts', async () => {
    const styles = await store.styles.list();
    expect(styles[0]).toMatchObject({ id: 'builtin:default', builtin: true });
    expect(await store.styles.resolvePrompt('builtin:formal')).toContain('正式');
    expect(await store.styles.resolvePrompt('')).toBe('');
    expect(await codeOf(store.styles.resolvePrompt('u:missing'))).toBe('notFound:style');
  });

  it('creates, edits and deletes custom styles but never built-in ones', async () => {
    const created = await store.styles.create({ name: '海盗', prompt: '像海盗一样说话' });
    expect(created).toMatchObject({ emoji: '✨', builtin: false });
    expect(created.id).toMatch(/^u:/);
    const edited = await store.styles.update(created.id, { name: '海盗2', emoji: '🏴‍☠️', prompt: '更像海盗' });
    expect(edited.name).toBe('海盗2');
    expect(await store.styles.resolvePrompt(created.id)).toBe('更像海盗');
    expect((await store.styles.list()).at(-1)!.id).toBe(created.id);
    expect(await codeOf(store.styles.update('builtin:formal', { name: 'x', prompt: 'y' }))).toBe('builtin:style');
    expect(await codeOf(store.styles.remove('builtin:formal'))).toBe('builtin:style');
    await store.styles.remove(created.id);
    expect(await codeOf(store.styles.remove(created.id))).toBe('notFound:style');
  });

  it('validates lengths and caps the number of custom styles', async () => {
    expect(await codeOf(store.styles.create({ name: 'x'.repeat(21), prompt: 'p' }))).toBe('invalid:name');
    expect(await codeOf(store.styles.create({ name: 'n', prompt: '' }))).toBe('invalid:prompt');
    for (let n = 0; n < MAX_CUSTOM_STYLES; n++) await store.styles.create({ name: `s${n}`, prompt: 'p' });
    expect(await codeOf(store.styles.create({ name: 'one more', prompt: 'p' }))).toBe('limit:styles');
  });
});

describe('glossaries', () => {
  const input = { name: '医学', from: 'en', to: 'zh' };

  it('manages glossaries and counts their entries', async () => {
    const glossary = await store.glossaries.create(input);
    await store.glossaries.addEntry(glossary.id, { src: 'GPU', dst: '显卡' });
    expect((await store.glossaries.list())[0]).toMatchObject({ id: glossary.id, entryCount: 1 });
    const renamed = await store.glossaries.update(glossary.id, { name: '硬件' });
    expect(renamed).toMatchObject({ name: '硬件', entryCount: 1 });
    expect(await codeOf(store.glossaries.create({ ...input, from: 'xx' }))).toBe('invalid:from');
    await store.glossaries.remove(glossary.id);
    expect(await store.glossaries.list()).toEqual([]);
    expect(await codeOf(store.glossaries.listEntries(glossary.id))).toBe('notFound:glossary');
  });

  it('rejects duplicate sources case-insensitively and edits entries', async () => {
    const { id } = await store.glossaries.create(input);
    const gpu = await store.glossaries.addEntry(id, { src: 'GPU', dst: '显卡' });
    expect(await codeOf(store.glossaries.addEntry(id, { src: 'gpu', dst: 'x' }))).toBe('duplicate:src');
    const cpu = await store.glossaries.addEntry(id, { src: 'CPU', dst: '处理器' });
    expect(await codeOf(store.glossaries.updateEntry(id, cpu.id, { src: 'Gpu', dst: 'x' }))).toBe('duplicate:src');
    expect(await store.glossaries.updateEntry(id, gpu.id, { src: 'GPU', dst: '图形处理器' })).toMatchObject({ dst: '图形处理器' });
    expect((await store.glossaries.listEntries(id, { q: '处理' })).total).toBe(2);
    await store.glossaries.removeEntry(id, cpu.id);
    expect(await codeOf(store.glossaries.removeEntry(id, cpu.id))).toBe('notFound:entry');
  });

  it('round-trips entries through CSV, including quotes, commas and line breaks', async () => {
    const { id } = await store.glossaries.create(input);
    const pairs = [
      { src: 'plain', dst: '普通' },
      { src: 'a, b', dst: '逗号' },
      { src: 'say "hi"', dst: '引号' },
      { src: 'two\nlines', dst: '换行' },
    ];
    for (const pair of pairs) await store.glossaries.addEntry(id, pair);
    const { name, csv } = await store.glossaries.exportCsv(id);
    expect(name).toBe('医学');
    expect(csv.startsWith('\ufeff原文,译文\r\n')).toBe(true);

    const copy = await store.glossaries.create({ ...input, name: 'copy' });
    expect(await store.glossaries.importCsv(copy.id, csv)).toEqual({ imported: 4 });
    expect((await store.glossaries.resolveEntries(copy.id)).sort((a, b) => a.src.localeCompare(b.src)))
      .toEqual([...pairs].sort((a, b) => a.src.localeCompare(b.src)));
  });

  it('imports tab separated text, skips headers, duplicates and invalid rows', async () => {
    const { id } = await store.glossaries.create(input);
    await store.glossaries.addEntry(id, { src: 'old', dst: '旧' });
    const result = await store.glossaries.importCsv(id, 'term\ttranslation\nnew\t新\nOLD\t重复\nempty\t\n\n');
    expect(result).toEqual({ imported: 1 });
    expect((await store.glossaries.listEntries(id)).total).toBe(2);
    expect(await codeOf(store.glossaries.importCsv(id, '   '))).toBe('invalid:csv');
  });

  it('refuses an import over the row limit without changing anything', async () => {
    const { id } = await store.glossaries.create(input);
    const rows = Array.from({ length: 5001 }, (_, n) => `s${n},t${n}`).join('\n');
    expect(await codeOf(store.glossaries.importCsv(id, rows))).toBe('limit:rows');
    expect((await store.glossaries.listEntries(id)).total).toBe(0);
  });

  it('copies a bundled glossary and resolves bundled and own glossaries for translation', async () => {
    const copy = await store.glossaries.addCommon('common:medicine', '来自常用词库');
    expect(copy).toMatchObject({ name: '医学', from: 'en', to: 'zh', description: '来自常用词库' });
    expect(copy.entryCount).toBeGreaterThan(10);
    const own = await store.glossaries.resolveEntries(copy.id);
    const bundled = await store.glossaries.resolveEntries('common:medicine');
    expect(own).toHaveLength(copy.entryCount);
    expect(bundled).toContainEqual({ src: 'hypertension', dst: '高血压' });
    expect(await store.glossaries.resolveEntries('')).toEqual([]);
    expect(await codeOf(store.glossaries.addCommon('common:nope', ''))).toBe('notFound:common glossary');
    expect(await codeOf(store.glossaries.resolveEntries('g_missing'))).toBe('notFound:glossary');
  });
});

describe('CSV reader', () => {
  it('follows the desktop quoting rules', () => {
    expect(parseCsv('a,"b ""q"" c",\r\n"x\ny",z\n\n', ',')).toEqual([['a', 'b "q" c', ''], ['x\ny', 'z']]);
    expect(parseCsv('\ufeffa,b', ',')).toEqual([['a', 'b']]);
    expect(parseCsv('a"b,c', ',')).toEqual([['a"b', 'c']]);
  });
});
