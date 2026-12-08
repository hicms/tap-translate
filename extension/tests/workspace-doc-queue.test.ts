import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { TapTranslateError } from '../lib/errors';
import type { ParsedParagraph } from '../lib/workspace/doc-model';
import { createDocQueue, restoreMarkdown, stripMarkdown, type ParagraphRequest } from '../lib/workspace/doc-queue';
import { openWorkspaceDb } from '../lib/workspace/db';
import { isActiveStatus, type NewDoc } from '../lib/workspace/docs';
import { createWorkspaceStore, type WorkspaceStore } from '../lib/workspace/store';
import { provider, settingsWith } from './helpers/workspace-settings';

let counter = 0;
let store: WorkspaceStore;

beforeEach(() => {
  const opened = openWorkspaceDb(`workspace-queue-test-${++counter}`);
  store = createWorkspaceStore(() => opened);
});

const newDoc = (overrides: Partial<NewDoc> = {}): NewDoc => ({
  title: 'Report', sourceName: 'report.txt', ext: 'txt', from: 'en', to: 'zh',
  providerId: 'p1', modelId: 'm1', model: 'm1', glossaryId: '', styleId: '',
  paragraphs: [{ src: 'one' }, { src: 'two' }, { src: 'three' }, { src: 'four' }, { src: 'five' }],
  ...overrides,
});

const wait = (ms = 3) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => Promise<boolean> | boolean, label: string) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    if (await check()) return;
    await wait();
  }
  throw new Error(`timed out waiting for ${label}`);
}

const idle = async () => (await store.docs.list({ pageSize: 100 })).items.every((doc) => !isActiveStatus(doc.status));

function harness(options: {
  translate?: (request: ParagraphRequest, signal: AbortSignal) => Promise<string>;
  settings?: ReturnType<typeof settingsWith>;
  permission?: boolean;
} = {}) {
  const requests: ParagraphRequest[] = [];
  const sleeps: number[] = [];
  let inFlight = 0;
  let peak = 0;
  const translate = options.translate ?? (async (request: ParagraphRequest) => `${request.to}:${request.text}`);
  const queue = createDocQueue({
    store,
    getSettings: async () => options.settings ?? settingsWith([provider('p1', 'm1')]),
    translate: async (request, signal) => {
      requests.push(request);
      inFlight++;
      peak = Math.max(peak, inFlight);
      try {
        return await translate(request, signal);
      } finally {
        inFlight--;
      }
    },
    hasPermission: async () => options.permission ?? true,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  const controller = new AbortController();
  const running = { current: null as Promise<void> | null };
  return {
    queue, requests, sleeps, controller,
    peak: () => peak,
    start() {
      running.current = queue.run(controller.signal);
    },
    async stop() {
      controller.abort();
      await running.current;
    },
    /** Runs the queue until nothing is waiting or in progress, then stops it. */
    async settle() {
      this.start();
      await until(idle, 'the queue to go idle');
      await this.stop();
    },
  };
}

describe('document queue', () => {
  it('translates every paragraph, three at a time, and records the document', async () => {
    const doc = await store.docs.create(newDoc({
      paragraphs: [...Array.from({ length: 9 }, (_, n): ParsedParagraph => ({ src: `paragraph ${n}` })), { src: '```\ncode\n```', skip: true }],
    }));
    const run = harness({ translate: async (request) => { await wait(8); return `${request.to}:${request.text}`; } });
    await run.settle();
    expect(run.peak()).toBe(3);
    expect(run.requests).toHaveLength(9);
    expect(await store.docs.get(doc.id)).toMatchObject({ status: 'done', done: 10, total: 10 });
    const paragraphs = await store.docs.paragraphs(doc.id);
    expect(paragraphs.slice(0, 9).every((p) => p.dst === `zh:${p.src}` && p.ok)).toBe(true);
    expect(paragraphs[9]).toMatchObject({ dst: '', skip: true });
    expect((await store.history.list({ type: 'doc' })).items).toHaveLength(1);
  });

  it('sends the chosen engine, style and only the glossary terms a paragraph uses', async () => {
    const glossary = await store.glossaries.create({ name: 'Terms', from: 'en', to: 'zh' });
    await store.glossaries.addEntry(glossary.id, { src: 'apple', dst: '苹果' });
    await store.glossaries.addEntry(glossary.id, { src: 'pear', dst: '梨' });
    const style = await store.styles.create({ name: 'Formal', emoji: '🎩', prompt: 'Be formal.' });
    await store.docs.create(newDoc({ glossaryId: glossary.id, styleId: style.id, paragraphs: [{ src: 'I like an apple.' }] }));
    const run = harness();
    await run.settle();
    expect(run.requests).toEqual([expect.objectContaining({
      text: 'I like an apple.', from: 'en', to: 'zh', mode: 'standard', stream: false,
      providerId: 'p1', modelId: 'm1', stylePrompt: 'Be formal.', entries: [{ src: 'apple', dst: '苹果' }],
    })]);
  });

  it('keeps Markdown markers out of the translation and puts them back', async () => {
    const doc = await store.docs.create(newDoc({
      ext: 'md', paragraphs: [{ src: '## Title' }, { src: '- first\n- second' }, { src: '1. one\nplain' }],
    }));
    const run = harness({ translate: async (request) => request.text.toUpperCase() });
    await run.settle();
    expect(run.requests.map((request) => request.text)).toEqual(['Title', 'first\nsecond', 'one\nplain']);
    expect((await store.docs.paragraphs(doc.id)).map((p) => p.dst)).toEqual(['## TITLE', '- FIRST\n- SECOND', '1. ONE\nPLAIN']);
  });

  it('retries a transient failure with a growing pause', async () => {
    await store.docs.create(newDoc({ paragraphs: [{ src: 'only' }] }));
    let calls = 0;
    const run = harness({
      translate: async () => {
        if (++calls < 3) throw new TapTranslateError('NETWORK_ERROR');
        return 'ok';
      },
    });
    await run.settle();
    expect(calls).toBe(3);
    expect(run.sleeps).toEqual([1500, 3000]);
    expect((await store.docs.list()).items[0]!.status).toBe('done');
  });

  it('fails the document when retries run out, and a retry only redoes what is missing', async () => {
    const doc = await store.docs.create(newDoc({ paragraphs: [{ src: 'good' }, { src: 'bad' }, { src: 'later' }] }));
    const failing = harness({
      translate: async (request) => {
        if (request.text === 'bad') throw new TapTranslateError('RATE_LIMITED', { detail: 'slow down' });
        return `done:${request.text}`;
      },
    });
    await failing.settle();
    expect(await store.docs.get(doc.id)).toMatchObject({ status: 'failed', errorCode: 'RATE_LIMITED', error: 'slow down' });
    expect(failing.requests.filter((request) => request.text === 'bad')).toHaveLength(3);
    const kept = (await store.docs.paragraphs(doc.id)).filter((p) => p.ok).map((p) => p.src);
    expect(kept).not.toContain('bad');

    await store.docs.retry(doc.id);
    const second = harness();
    await second.settle();
    expect(second.requests.map((request) => request.text).sort()).toEqual(['bad', ...['good', 'later'].filter((text) => !kept.includes(text))].sort());
    expect(await store.docs.get(doc.id)).toMatchObject({ status: 'done' });
  });

  it('does not retry a failure that retrying cannot fix', async () => {
    const doc = await store.docs.create(newDoc({ paragraphs: [{ src: 'only' }] }));
    const run = harness({ translate: async () => { throw new TapTranslateError('AUTH_INVALID', { detail: 'bad key' }); } });
    await run.settle();
    expect(run.requests).toHaveLength(1);
    expect(await store.docs.get(doc.id)).toMatchObject({ status: 'failed', errorCode: 'AUTH_INVALID' });
  });

  it('falls back to the default engine, and fails clearly without one or without permission', async () => {
    const stray = await store.docs.create(newDoc({ providerId: 'gone', modelId: 'gone', paragraphs: [{ src: 'a' }] }));
    const fallback = harness();
    await fallback.settle();
    expect(fallback.requests[0]).toMatchObject({ providerId: 'p1', modelId: 'm1' });
    expect((await store.docs.get(stray.id))!.status).toBe('done');

    const noEngine = await store.docs.create(newDoc({ paragraphs: [{ src: 'a' }] }));
    const none = harness({ settings: settingsWith([]) });
    await none.settle();
    expect(await store.docs.get(noEngine.id)).toMatchObject({ status: 'failed', errorCode: 'CONFIG_REQUIRED' });
    expect(none.requests).toHaveLength(0);

    const noAccess = await store.docs.create(newDoc({ paragraphs: [{ src: 'a' }] }));
    const denied = harness({ permission: false });
    await denied.settle();
    expect(await store.docs.get(noAccess.id)).toMatchObject({ status: 'failed', errorCode: 'PERMISSION_REQUIRED' });
    expect(denied.requests).toHaveLength(0);
  });

  it('drops the results of a run that was restarted and translates again with the new options', async () => {
    const doc = await store.docs.create(newDoc({ paragraphs: [{ src: 'a' }, { src: 'b' }] }));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const run = harness({
      translate: async (request) => {
        if (request.to === 'zh') await gate;
        return `${request.to}:${request.text}`;
      },
    });
    run.start();
    await until(() => run.requests.length === 2, 'both paragraphs in flight');
    await store.docs.restart(doc.id, { to: 'ja' });
    run.queue.cancel(doc.id);
    release();
    await until(idle, 'the restarted document to finish');
    await run.stop();
    expect(await store.docs.get(doc.id)).toMatchObject({ status: 'done', to: 'ja' });
    expect((await store.docs.paragraphs(doc.id)).map((p) => p.dst)).toEqual(['ja:a', 'ja:b']);
    expect((await store.history.list({ type: 'doc' })).items).toHaveLength(1);
  });

  it('stops working on a document that is removed', async () => {
    const doc = await store.docs.create(newDoc({ paragraphs: Array.from({ length: 20 }, (_, n) => ({ src: `p${n}` })) }));
    const run = harness({ translate: async (request) => { await wait(10); return request.text; } });
    run.start();
    await until(() => run.requests.length >= 3, 'work to start');
    await store.docs.remove(doc.id);
    run.queue.cancel(doc.id);
    await wait(60);
    const settled = run.requests.length;
    await wait(60);
    expect(run.requests.length).toBe(settled);
    expect(settled).toBeLessThan(20);
    await run.stop();
    expect((await store.history.list()).total).toBe(0);
  });

  it('resumes a document a closed page left half done, translating only what is missing', async () => {
    const doc = await store.docs.create(newDoc({ paragraphs: [{ src: 'a' }, { src: 'b' }, { src: 'c' }] }));
    const claimed = (await store.docs.claim())!;
    await store.docs.completeParagraph(doc.id, 0, 'A', claimed.run);
    expect((await store.docs.get(doc.id))!.status).toBe('processing');

    const run = harness();
    await run.settle();
    expect(run.requests.map((request) => request.text)).toEqual(['b', 'c']);
    expect((await store.docs.paragraphs(doc.id)).map((p) => p.dst)).toEqual(['A', 'zh:b', 'zh:c']);
    expect((await store.docs.get(doc.id))!.status).toBe('done');
  });

  it('leaves a document unfinished when the page stops it, and the next run completes it', async () => {
    const doc = await store.docs.create(newDoc({ paragraphs: Array.from({ length: 6 }, (_, n) => ({ src: `p${n}` })) }));
    const first = harness({ translate: async (_request, signal) => {
      await new Promise<void>((resolve) => { signal.addEventListener('abort', () => resolve(), { once: true }); });
      throw new DOMException('Aborted', 'AbortError');
    } });
    first.start();
    await until(() => first.requests.length === 3, 'work to start');
    await first.stop();
    expect((await store.docs.get(doc.id))!.status).toBe('processing');
    const second = harness();
    await second.settle();
    expect((await store.docs.get(doc.id))!.status).toBe('done');
    expect(second.requests).toHaveLength(6);
  });

  it('wakes up when work arrives while it is idle', async () => {
    const run = harness();
    run.start();
    await wait(20);
    const doc = await store.docs.create(newDoc({ paragraphs: [{ src: 'late' }] }));
    run.queue.kick();
    await until(async () => (await store.docs.get(doc.id))!.status === 'done', 'the new document');
    await run.stop();
  });
});

describe('markdown markers', () => {
  it('strips headings, quotes, bullets and numbers line by line', () => {
    expect(stripMarkdown('# A\n> b\n  - c\n3) d\ne')).toEqual({ body: 'A\nb\nc\nd\ne', prefixes: ['# ', '> ', '  - ', '3) ', ''] });
  });

  it('falls back to the first marker when the translation changed the line count', () => {
    expect(restoreMarkdown('x\ny', ['- ', '- ', '- '])).toBe('- x\ny');
    expect(restoreMarkdown('x\ny', ['- ', '* '])).toBe('- x\n* y');
  });
});
