import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { openWorkspaceDb } from '../lib/workspace/db';
import type { NewDoc } from '../lib/workspace/docs';
import { WorkspaceDataError } from '../lib/workspace/errors';
import { createWorkspaceStore, type WorkspaceStore } from '../lib/workspace/store';

let counter = 0;
let store: WorkspaceStore;

beforeEach(() => {
  const opened = openWorkspaceDb(`workspace-docs-test-${++counter}`);
  store = createWorkspaceStore(() => opened);
});

const newDoc = (overrides: Partial<NewDoc> = {}): NewDoc => ({
  title: 'Report', sourceName: 'report.txt', ext: 'txt', from: 'en', to: 'zh',
  providerId: 'p1', modelId: 'm1', model: 'm1 · P1', glossaryId: '', styleId: '',
  paragraphs: [{ src: 'one' }, { src: 'two' }, { src: '```\ncode\n```', skip: true }],
  ...overrides,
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

describe('documents', () => {
  it('creates a queued document whose skipped paragraphs already count as done', async () => {
    const doc = await store.docs.create(newDoc());
    expect(doc).toMatchObject({ status: 'queued', total: 3, done: 1, run: 0, errorCode: '' });
    expect(await store.docs.get(doc.id)).toEqual(doc);
    expect(await store.docs.get('missing')).toBeNull();
    const paragraphs = await store.docs.paragraphs(doc.id);
    expect(paragraphs.map((p) => [p.idx, p.ok, p.skip ?? false])).toEqual([[0, false, false], [1, false, false], [2, true, true]]);
    expect((await store.docs.pending(doc.id)).map((p) => p.src)).toEqual(['one', 'two']);
  });

  it('keeps paragraphs in numeric order and keeps subtitle timing', async () => {
    const paragraphs = Array.from({ length: 12 }, (_, n) => ({ src: `p${n}`, time: `00:00:0${n % 10},000 --> 00:00:09,000`, ...(n === 3 ? { cueId: 'intro' } : {}) }));
    const doc = await store.docs.create(newDoc({ ext: 'srt', paragraphs }));
    const stored = await store.docs.paragraphs(doc.id);
    expect(stored.map((p) => p.src)).toEqual(paragraphs.map((p) => p.src));
    expect(stored[3]).toMatchObject({ cueId: 'intro', time: '00:00:03,000 --> 00:00:09,000' });
  });

  it('rejects documents it cannot hold', async () => {
    expect(await codeOf(store.docs.create(newDoc({ paragraphs: [] })))).toBe('limit:paragraphs');
    expect(await codeOf(store.docs.create(newDoc({ to: 'auto' })))).toBe('invalid:to');
    expect(await codeOf(store.docs.create(newDoc({ from: 'xx' })))).toBe('invalid:from');
    expect(await codeOf(store.docs.create(newDoc({ title: ' ', sourceName: ' ' })))).toBe('invalid:title');
  });

  it('lists newest first, split into documents and subtitles, with search and paging', async () => {
    await store.docs.create(newDoc({ title: 'Alpha' }));
    await store.docs.create(newDoc({ title: 'Clip', sourceName: 'clip.srt', ext: 'srt', paragraphs: [{ src: 'hi', time: '00:00:01,000 --> 00:00:02,000' }] }));
    await store.docs.create(newDoc({ title: 'Beta', sourceName: 'beta.md', ext: 'md' }));
    expect((await store.docs.list()).items.map((d) => d.title)).toEqual(['Beta', 'Clip', 'Alpha']);
    expect((await store.docs.list({ group: 'doc' })).items.map((d) => d.title)).toEqual(['Beta', 'Alpha']);
    expect((await store.docs.list({ group: 'subtitle' })).items.map((d) => d.title)).toEqual(['Clip']);
    expect((await store.docs.list({ q: 'BETA.md' })).total).toBe(1);
    const second = await store.docs.list({ page: 2, pageSize: 2 });
    expect([second.items.length, second.total]).toEqual([1, 3]);
  });
});

describe('document work', () => {
  it('hands out the oldest queued document once and resets half-done ones', async () => {
    const first = await store.docs.create(newDoc({ title: 'First' }));
    const second = await store.docs.create(newDoc({ title: 'Second' }));
    expect((await store.docs.claim())).toMatchObject({ id: first.id, status: 'processing' });
    expect((await store.docs.claim())).toMatchObject({ id: second.id });
    expect(await store.docs.claim()).toBeNull();
    await store.docs.resetProcessing();
    expect((await store.docs.get(first.id))).toMatchObject({ status: 'queued', run: 1 });
    expect((await store.docs.claim())).toMatchObject({ id: first.id });
  });

  it('stores translations only for the current run and counts each paragraph once', async () => {
    const created = await store.docs.create(newDoc());
    const doc = (await store.docs.claim())!;
    expect(await store.docs.completeParagraph(doc.id, 0, '一', doc.run + 1)).toBe(false);
    expect(await store.docs.completeParagraph(doc.id, 0, '一', doc.run)).toBe(true);
    expect((await store.docs.get(doc.id))!.done).toBe(created.done + 1);
    // A hand edit made while the paragraph was in flight wins over the late machine translation.
    await store.docs.editParagraph(doc.id, 1, '我的');
    expect(await store.docs.completeParagraph(doc.id, 1, '二', doc.run)).toBe(true);
    expect((await store.docs.paragraphs(doc.id))[1]).toMatchObject({ dst: '我的', ok: true });
    expect((await store.docs.get(doc.id))!.done).toBe(3);
  });

  it('refuses writes once the document is removed or restarted', async () => {
    await store.docs.create(newDoc());
    const doc = (await store.docs.claim())!;
    await store.docs.restart(doc.id);
    expect(await store.docs.completeParagraph(doc.id, 0, '一', doc.run)).toBe(false);
    await store.docs.remove(doc.id);
    expect(await store.docs.completeParagraph(doc.id, 0, '一', doc.run)).toBe(false);
  });

  it('edits translated text by hand, but never a skipped paragraph', async () => {
    const created = await store.docs.create(newDoc());
    await store.docs.editParagraph(created.id, 0, 'first');
    await store.docs.editParagraph(created.id, 0, 'first again');
    expect((await store.docs.get(created.id))!.done).toBe(2);
    expect(await codeOf(store.docs.editParagraph(created.id, 2, 'x'))).toBe('notFound:paragraph');
    expect(await codeOf(store.docs.editParagraph('missing', 0, 'x'))).toBe('notFound:doc');
  });

  it('finishes only when every paragraph is done, and writes one history record', async () => {
    const created = await store.docs.create(newDoc({ title: 'Report' }));
    const doc = (await store.docs.claim())!;
    await store.docs.completeParagraph(doc.id, 0, '一', doc.run);
    expect(await store.docs.finish(doc.id, doc.run)).toBeNull();
    await store.docs.completeParagraph(doc.id, 1, '二', doc.run);
    expect(await store.docs.finish(doc.id, doc.run + 1)).toBeNull();
    expect(await store.docs.finish(doc.id, doc.run)).toMatchObject({ status: 'done', done: 3 });
    const history = (await store.history.list({ type: 'doc' })).items;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ type: 'doc', src: 'Report', dst: '一 二', from: 'en', to: 'zh', model: 'm1 · P1', refId: created.id });
  });

  it('records the failure, and a retry keeps finished paragraphs', async () => {
    const created = await store.docs.create(newDoc());
    const doc = (await store.docs.claim())!;
    await store.docs.completeParagraph(doc.id, 0, '一', doc.run);
    await store.docs.fail(doc.id, doc.run, 'RATE_LIMITED', 'slow down');
    expect(await store.docs.get(created.id)).toMatchObject({ status: 'failed', errorCode: 'RATE_LIMITED', error: 'slow down' });
    const retried = await store.docs.retry(created.id);
    expect(retried).toMatchObject({ status: 'queued', errorCode: '', error: '', run: doc.run + 1 });
    expect((await store.docs.pending(created.id)).map((p) => p.idx)).toEqual([1]);
    expect(await store.docs.retry(created.id)).toMatchObject({ status: 'queued', run: doc.run + 1 });
  });

  it('restarts from scratch with new options and drops the old history record', async () => {
    const created = await store.docs.create(newDoc());
    const doc = (await store.docs.claim())!;
    await store.docs.completeParagraph(doc.id, 0, '一', doc.run);
    await store.docs.completeParagraph(doc.id, 1, '二', doc.run);
    await store.docs.finish(doc.id, doc.run);
    const restarted = await store.docs.restart(created.id, { to: 'ja', providerId: 'p2', modelId: 'm2', model: 'm2 · P2', glossaryId: 'g', styleId: 's' });
    expect(restarted).toMatchObject({ status: 'queued', to: 'ja', providerId: 'p2', modelId: 'm2', model: 'm2 · P2', glossaryId: 'g', styleId: 's', done: 1, run: doc.run + 1 });
    expect((await store.docs.paragraphs(created.id)).map((p) => [p.dst, p.ok])).toEqual([['', false], ['', false], ['', true]]);
    expect((await store.history.list({ type: 'doc' })).total).toBe(0);
    expect(await codeOf(store.docs.restart(created.id, { to: 'auto' }))).toBe('invalid:to');
  });

  it('removes a document with its paragraphs and history record', async () => {
    const created = await store.docs.create(newDoc());
    const doc = (await store.docs.claim())!;
    await store.docs.editParagraph(doc.id, 0, 'a');
    await store.docs.editParagraph(doc.id, 1, 'b');
    await store.docs.finish(doc.id, doc.run);
    await store.docs.remove(created.id);
    expect(await store.docs.get(created.id)).toBeNull();
    expect(await store.docs.paragraphs(created.id)).toEqual([]);
    expect((await store.history.list()).total).toBe(0);
    expect(await codeOf(store.docs.remove(created.id))).toBe('notFound:doc');
  });
});
