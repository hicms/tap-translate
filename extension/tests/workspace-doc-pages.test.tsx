// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { translateInWorkspace } from '../lib/workspace/client';
import { downloadBlob } from '../lib/workspace/download';
import type { NewDoc } from '../lib/workspace/docs';
import { workspaceStore } from '../lib/workspace/store';
import { flush, isDisabled, provider, settingsWith, stubChrome, until, workspacePage } from './helpers/workspace-page';

// The queue reads the settings itself, as it does in the real page.
const stored = vi.hoisted(() => ({ settings: null as unknown }));
vi.mock('../lib/settings/storage', async (original) => ({ ...(await original<typeof import('../lib/settings/storage')>()), getSettings: vi.fn(async () => stored.settings) }));
vi.mock('../lib/workspace/client', () => ({ translateInWorkspace: vi.fn(), explainInWorkspace: vi.fn() }));
vi.mock('../lib/workspace/download', async (original) => ({ ...(await original<typeof import('../lib/workspace/download')>()), downloadBlob: vi.fn() }));

const translate = vi.mocked(translateInWorkspace);
const download = vi.mocked(downloadBlob);
const page = workspacePage();
const settings = { ...settingsWith([provider('a', 'model-a')]), targetLang: 'zh-CN' as const };

const seed = (overrides: Partial<NewDoc> = {}) => workspaceStore.docs.create({
  title: 'Report', sourceName: 'report.txt', ext: 'txt', from: 'en', to: 'zh',
  providerId: 'a', modelId: 'model-a', model: 'model-a', glossaryId: '', styleId: '',
  paragraphs: [{ src: 'First paragraph' }, { src: 'Second paragraph' }],
  ...overrides,
});

/** A finished document, so the queue leaves it alone. */
async function seedDone(overrides: Partial<NewDoc> = {}) {
  const doc = await seed(overrides);
  const claimed = await workspaceStore.docs.claim();
  for (const paragraph of await workspaceStore.docs.pending(doc.id)) {
    await workspaceStore.docs.completeParagraph(doc.id, paragraph.idx, `译:${paragraph.src}`, claimed!.run);
  }
  await workspaceStore.docs.finish(doc.id, claimed!.run);
  return doc;
}

// jsdom's File has no arrayBuffer().
File.prototype.arrayBuffer ??= function arrayBuffer(this: File) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(this);
  });
};

const radio = (value: string) => document.querySelector<HTMLElement>(`button[role="radio"][data-value="${value}"]`)!;

async function chooseFile(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(async () => {
  stored.settings = settings;
  localStorage.clear();
  translate.mockReset();
  translate.mockImplementation(async (request) => `译:${request.text}`);
  download.mockReset();
  stubChrome();
  await workspaceStore.history.clear();
  for (const group of ['doc', 'subtitle'] as const) {
    for (const doc of (await workspaceStore.docs.list({ group, pageSize: 100 })).items) await workspaceStore.docs.remove(doc.id);
  }
});

afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
});

describe('document page', () => {
  it('shows an empty list and the upload area', async () => {
    await page.mount('#/doc', settings, () => page.contains('No documents yet'), 'the empty list');
    expect(page.contains('Click to choose a file, or drop it here')).toBe(true);
  });

  it('translates a chosen file, lists it and opens it in the reader', async () => {
    await page.mount('#/doc', settings, () => page.contains('No documents yet'), 'the empty list');
    await chooseFile(new File(['Hello there.\n\nSee you soon.'], 'notes.txt', { type: 'text/plain' }));
    await until(() => page.contains('Paragraphs: 2'), 'the parsed summary');
    await page.click('Start translating');

    await until(() => page.contains('notes') && page.contains('Done'), 'the finished document');
    const [doc] = (await workspaceStore.docs.list({ group: 'doc' })).items;
    expect(doc).toMatchObject({ title: 'notes', status: 'done', providerId: 'a', from: 'en', to: 'zh' });
    expect((await workspaceStore.docs.paragraphs(doc!.id)).map((p) => p.dst)).toEqual(['译:Hello there.', '译:See you soon.']);
    expect((await workspaceStore.history.list({ type: 'doc' })).total).toBe(1);

    await page.click('Open');
    await until(() => page.contains('译:Hello there.'), 'the reader');
    expect(window.location.hash).toBe(`#/read/${doc!.id}`);
    expect(page.contains('Hello there.')).toBe(true);
  });

  it('translates into the other language when the file is already in the target language', async () => {
    stored.settings = { ...settings, targetLang: 'en' };
    await page.mount('#/doc', { ...settings, targetLang: 'en' }, () => page.contains('No documents yet'), 'the empty list');
    await chooseFile(new File(['Hello there.'], 'notes.txt', { type: 'text/plain' }));
    await until(() => page.contains('Paragraphs: 1'), 'the parsed summary');
    await page.click('Start translating');
    await until(() => page.contains('Done'), 'the finished document');
    expect((await workspaceStore.docs.list({ group: 'doc' })).items[0]).toMatchObject({ from: 'en', to: 'zh', status: 'done' });
  });

  it('rejects an unsupported file and sends a subtitle file to the subtitle page', async () => {
    await page.mount('#/doc', settings, () => page.contains('No documents yet'), 'the empty list');
    await chooseFile(new File(['x'], 'photo.png', { type: 'image/png' }));
    await until(() => page.contains('is not an accepted file type'), 'the unsupported message');
    await chooseFile(new File(['1\n00:00:01,000 --> 00:00:02,000\nHi\n'], 'movie.srt'));
    await until(() => page.contains('Translate it on the Subtitles page.'), 'the subtitle hint');
    expect(await workspaceStore.docs.list({ group: 'doc' })).toMatchObject({ total: 0 });
  });

  it('blocks starting when no provider is configured', async () => {
    await page.mount('#/doc', settingsWith([]), () => page.contains('Connect a model first'), 'the banner');
    expect(isDisabled(page.control('Document file'))).toBe(true);
  });

  it('retries a failed document and deletes one after confirmation', async () => {
    await seedDone({ title: 'Finished' });
    const failed = await seed({ title: 'Broken' });
    const claimed = await workspaceStore.docs.claim();
    await workspaceStore.docs.fail(failed.id, claimed!.run, 'RATE_LIMITED', '');
    await page.mount('#/doc', settings, () => page.contains('Broken') && page.contains('Finished'), 'the list');
    expect(page.contains('Failed')).toBe(true);

    await page.click('More actions');
    await page.click('Retry');
    await until(() => !page.contains('Failed') && page.contains('Done'), 'the retried document');
    expect((await workspaceStore.docs.get(failed.id))?.status).toBe('done');

    await page.click('More actions');
    await page.click('Delete');
    await until(() => page.contains('Delete this file?'), 'the confirmation');
    await page.clickInDialog('Delete');
    await until(() => !page.contains('Broken'), 'the deletion');
    expect(page.contains('Finished')).toBe(true);
    expect((await workspaceStore.docs.list({ group: 'doc' })).total).toBe(1);
  });

  it('translates a document again with the dialog', async () => {
    const doc = await seedDone({ title: 'Finished' });
    await page.mount('#/doc', settings, () => page.contains('Finished'), 'the list');
    await page.click('More actions');
    await page.click('Translate again');
    await until(() => page.contains('The current translation is replaced'), 'the dialog');
    translate.mockImplementation(async (request) => `再:${request.text}`);
    await page.clickInDialog('Translate');
    const retranslated = async () => (await workspaceStore.docs.paragraphs(doc.id)).every((p) => p.dst.startsWith('再:'));
    for (let attempt = 0; attempt < 200 && !(await retranslated()); attempt++) await flush();
    expect(await retranslated()).toBe(true);
    expect(await workspaceStore.docs.get(doc.id)).toMatchObject({ status: 'done' });
  });
});

async function seedMany(count: number, overrides: Partial<NewDoc> = {}) {
  return seedDone({ title: 'Long', paragraphs: Array.from({ length: count }, (_, n) => ({ src: `L${n}x` })), ...overrides });
}

describe('reader page', () => {
  it('shows a chunk at a time and loads the rest on request', async () => {
    const doc = await seedMany(120);
    await page.mount(`#/read/${doc.id}`, settings, () => page.contains('L99x'), 'the reader');
    expect(page.contains('L100x')).toBe(false);
    await page.click('Show more');
    await until(() => page.contains('L119x'), 'the rest');
    expect(page.button('Show more')).toBeUndefined();
  });

  it('switches the reading mode and remembers it', async () => {
    const doc = await seedMany(3);
    await page.mount(`#/read/${doc.id}`, settings, () => page.contains('L0x'), 'the reader');
    await act(async () => radio('translated').click());
    await until(() => !/(?<!译:)L0x/.test(document.body.textContent ?? ''), 'translation only');
    expect(page.contains('译:L0x')).toBe(true);
    expect(JSON.parse(localStorage.getItem('tap-translate.workspace.reader')!)).toMatchObject({ mode: 'translated' });
  });

  it('saves a hand edit of a translation', async () => {
    const doc = await seedMany(2);
    await page.mount(`#/read/${doc.id}`, settings, () => page.contains('译:L0x'), 'the reader');
    await act(async () => document.querySelector<HTMLElement>('[role="button"][aria-label="Edit translation"]')!.click());
    await until(() => Boolean(page.field('Edit translation')), 'the editor');
    await page.type(page.field('Edit translation')!, 'my words');
    await page.click('Save');
    await until(() => page.contains('my words'), 'the edit');
    expect((await workspaceStore.docs.paragraphs(doc.id))[0]!.dst).toBe('my words');
  });

  it('downloads the translation and deletes the file', async () => {
    const doc = await seedMany(2);
    await page.mount(`#/read/${doc.id}`, settings, () => page.contains('译:L0x'), 'the reader');
    await page.click('Download');
    await until(() => Boolean(page.control('TXT')), 'the formats');
    await page.click('TXT');
    await until(() => download.mock.calls.length > 0, 'the download');
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]![0]).toBe('Long-translated.txt');

    await page.click('Delete');
    await until(() => page.contains('Delete this file?'), 'the confirmation');
    await page.clickInDialog('Delete');
    await until(() => window.location.hash === '#/doc', 'the document page');
    expect(await workspaceStore.docs.get(doc.id)).toBeNull();
  });

  it('says so when the file does not exist', async () => {
    await page.mount('#/read/missing', settings, () => page.contains('This file no longer exists'), 'the empty state');
  });
});

const cues = (count: number) => Array.from({ length: count }, (_, n) => ({ src: `S${n}x`, time: `00:00:${String(n % 60).padStart(2, '0')},000 --> 00:00:59,000` }));

describe('subtitle page', () => {
  it('shows the cues of a file 50 to a page', async () => {
    const doc = await seedDone({ title: 'Movie', sourceName: 'movie.srt', ext: 'srt', paragraphs: cues(60) });
    await page.mount(`#/subtitle?id=${doc.id}`, settings, () => page.contains('S49x'), 'the cues');
    expect(page.contains('S50x')).toBe(false);
    expect(page.contains('译:S0x')).toBe(true);
    expect(page.contains('00:00:01,000 --> 00:00:59,000')).toBe(true);
  });

  it('translates a chosen subtitle file and downloads it', async () => {
    await page.mount('#/subtitle', settings, () => page.contains('No subtitles yet'), 'the empty list');
    await chooseFile(new File(['1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nBye\n'], 'clip.srt'));
    await until(() => page.contains('Cues: 2'), 'the parsed summary');
    await page.click('Start translating');
    await until(() => page.contains('译:Hello') && page.contains('译:Bye'), 'the translated cues');
    await until(() => !isDisabled(page.control('Download')), 'the download menu');
    await page.click('Download');
    await until(() => Boolean(page.control('SRT')), 'the formats');
    await page.click('SRT');
    await until(() => download.mock.calls.length > 0, 'the download');
    expect(download.mock.calls[0]![0]).toBe('clip-translated.srt');
    expect(window.location.hash).toMatch(/^#\/subtitle\?id=/);

    await page.click('All subtitles');
    await until(() => page.contains('clip') && page.contains('Done'), 'the list');
  });

  it('keeps subtitle files out of the document list and refuses other files', async () => {
    await seedDone({ title: 'Movie', sourceName: 'movie.srt', ext: 'srt', paragraphs: cues(2) });
    await seedDone({ title: 'Report' });
    await page.mount('#/subtitle', settings, () => page.contains('Movie'), 'the list');
    expect(page.contains('Report')).toBe(false);
    await chooseFile(new File(['hello'], 'notes.txt'));
    await until(() => page.contains('Only SRT and VTT files work here'), 'the refusal');
  });
});

describe('history page with documents', () => {
  it('filters by type and opens a document record in the reader', async () => {
    const doc = await seedDone({ title: 'Report' });
    await workspaceStore.history.add({ type: 'text', src: 'Good morning', dst: '早上好', from: 'en', to: 'zh', model: 'model-a' });
    await page.mount('#/history', settings, () => page.contains('Good morning') && page.contains('First paragraph'), 'the records');

    await act(async () => radio('doc').click());
    await until(() => !page.contains('Good morning'), 'the document records');
    await page.click('Open in translator');
    await until(() => window.location.hash === `#/read/${doc.id}`, 'the reader');
  });
});
