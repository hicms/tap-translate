import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changedGroups } from '../lib/backup/compare';
import { createFullBackup, parseFullBackup, parseImportFile, restoreFullBackup } from '../lib/settings/backup';
import { workspaceStore } from '../lib/workspace/store';
import {
  emptyWorkspaceSnapshot, exportWorkspaceSnapshot, parseWorkspaceSnapshot, replaceWorkspaceSnapshot,
} from '../lib/workspace/snapshot';
import { mockChromeStorage } from './helpers/settings-storage';

function browser() {
  const data = mockChromeStorage();
  vi.stubGlobal('navigator', { locks: { request: vi.fn(async (_name, _options, run) => run({ name: _name })) } });
  Object.assign(chrome, {
    extension: { inIncognitoContext: false },
    runtime: { getManifest: () => ({ version: '0.1.2' }) },
    permissions: {
      getAll: vi.fn(async () => ({ origins: [], permissions: ['storage'] })),
      request: vi.fn(async () => true),
    },
  });
  return data;
}

async function fill() {
  await workspaceStore.history.add({ type: 'text', src: '你好', dst: 'Hello', from: 'zh', to: 'en', model: 'P · m' });
  await workspaceStore.favorites.add({ src: 'cache', dst: '缓存', from: 'en', to: 'zh' });
  await workspaceStore.styles.create({ name: 'Pirate', emoji: '🏴‍☠️', prompt: 'Talk like a pirate.' });
  const glossary = await workspaceStore.glossaries.create({ name: 'Terms', from: 'en', to: 'zh' });
  await workspaceStore.glossaries.addEntry(glossary.id, { src: 'Token', dst: '令牌' });
  const doc = await workspaceStore.docs.create({
    title: 'Notes', sourceName: 'notes.txt', ext: 'txt', from: 'en', to: 'zh', providerId: 'p', modelId: 'm', model: 'P · m',
    glossaryId: '', styleId: '', paragraphs: [{ src: 'First paragraph.' }, { src: 'Second paragraph.' }],
  });
  return { glossary, doc };
}

beforeEach(async () => { browser(); await replaceWorkspaceSnapshot(emptyWorkspaceSnapshot()); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('workspace in the full backup', () => {
  it('exports every workspace record and restores all of it, including the paragraphs of a document', async () => {
    const { doc } = await fill();
    const exported = await createFullBackup();
    expect(exported.workspace).toMatchObject({
      history: [expect.objectContaining({ src: '你好' })],
      favorites: [expect.objectContaining({ dst: '缓存' })],
      styles: [expect.objectContaining({ name: 'Pirate' })],
      glossaries: [expect.objectContaining({ name: 'Terms' })],
      glossaryEntries: [expect.objectContaining({ src: 'Token' })],
      docs: [expect.objectContaining({ id: doc.id })],
    });
    expect(exported.workspace!.docParagraphs.map(item => item.src)).toEqual(['First paragraph.', 'Second paragraph.']);
    expect(JSON.stringify(exported.workspace)).not.toContain('srcKey');

    const file = JSON.parse(JSON.stringify(exported));
    await replaceWorkspaceSnapshot(emptyWorkspaceSnapshot());
    expect((await workspaceStore.history.list()).total).toBe(0);
    await restoreFullBackup(parseFullBackup(file));
    expect((await workspaceStore.history.list()).items.map(item => item.src)).toEqual(['你好']);
    expect((await workspaceStore.favorites.list()).items.map(item => item.src)).toEqual(['cache']);
    expect((await workspaceStore.styles.list()).filter(item => !item.builtin).map(item => item.name)).toEqual(['Pirate']);
    expect(await workspaceStore.glossaries.list()).toEqual([expect.objectContaining({ name: 'Terms', entryCount: 1 })]);
    expect((await workspaceStore.docs.paragraphs(doc.id)).map(item => item.src)).toEqual(['First paragraph.', 'Second paragraph.']);
    // The lookup key is rebuilt, so duplicate detection still works after a restore.
    await expect(workspaceStore.glossaries.addEntry((await workspaceStore.glossaries.list())[0]!.id, { src: 'token', dst: 'x' })).rejects.toThrow('duplicate');
    expect(await exportWorkspaceSnapshot()).toEqual(exported.workspace);
  });

  it('keeps the current workspace when it restores a backup written before the workspace existed', async () => {
    await fill();
    const legacy = JSON.parse(JSON.stringify(await createFullBackup()));
    delete legacy.workspace;
    const parsed = parseImportFile(JSON.stringify(legacy));
    if (parsed.kind !== 'backup') throw new Error('Expected a backup');
    expect(parsed.backup.workspace).toBeUndefined();
    await restoreFullBackup(parsed.backup);
    expect((await workspaceStore.history.list()).total).toBe(1);
    expect((await workspaceStore.glossaries.list())).toHaveLength(1);
  });

  it('replaces the workspace with an empty one when the backup says it was empty', async () => {
    const empty = JSON.parse(JSON.stringify(await createFullBackup()));
    await fill();
    await restoreFullBackup(parseFullBackup(empty));
    expect((await workspaceStore.history.list()).total).toBe(0);
    expect(await workspaceStore.glossaries.list()).toEqual([]);
  });

  it('queues a document that was being translated again, under a new run', async () => {
    const { doc } = await fill();
    const claimed = await workspaceStore.docs.claim();
    expect(claimed).toMatchObject({ id: doc.id, status: 'processing' });
    const file = JSON.parse(JSON.stringify(await createFullBackup()));
    await restoreFullBackup(parseFullBackup(file));
    expect(await workspaceStore.docs.get(doc.id)).toMatchObject({ status: 'queued', run: claimed!.run + 1 });
  });

  it.each(['entry', 'paragraph', 'duplicate', 'field'])('rejects a workspace with a damaged %s before anything is written', async damage => {
    await fill();
    const raw = JSON.parse(JSON.stringify(await createFullBackup()));
    if (damage === 'entry') raw.workspace.glossaryEntries[0].glossaryId = 'g_missing';
    if (damage === 'paragraph') raw.workspace.docParagraphs[0].docId = 'missing';
    if (damage === 'duplicate') raw.workspace.favorites.push(raw.workspace.favorites[0]);
    if (damage === 'field') raw.workspace.history[0].extra = true;
    expect(() => parseFullBackup(raw)).toThrow();
    expect(() => parseWorkspaceSnapshot(raw.workspace)).toThrow();
  });

  it('leaves the old workspace untouched when a replacement fails halfway', async () => {
    await fill();
    const before = await exportWorkspaceSnapshot();
    const broken = { ...before, history: [], docParagraphs: [{ docId: 'x', idx: undefined }] } as never;
    await expect(replaceWorkspaceSnapshot(broken)).rejects.toThrow();
    expect(await exportWorkspaceSnapshot()).toEqual(before);
  });

  it('refuses to export a workspace that does not fit the 20 MiB backup limit instead of cutting it', async () => {
    const chunk = 'x'.repeat(190_000);
    const snapshot = emptyWorkspaceSnapshot();
    snapshot.history = Array.from({ length: 120 }, (_, n) => ({
      id: `h${n}`, type: 'text' as const, src: chunk, dst: chunk, from: 'en', to: 'zh', model: 'm', refId: null, createdAt: n,
    }));
    await replaceWorkspaceSnapshot(snapshot);
    await expect(createFullBackup()).rejects.toThrow('20 MiB');
    expect((await workspaceStore.history.list()).total).toBe(120);
  });

  it('shows the workspace as a difference only when the other backup carries one that differs', async () => {
    await fill();
    const local = await createFullBackup();
    const same = parseFullBackup(JSON.parse(JSON.stringify(local)));
    expect(changedGroups(local, same)).toEqual([]);
    const { workspace: _workspace, ...legacy } = same;
    expect(changedGroups(local, legacy)).toEqual([]);
    await workspaceStore.favorites.add({ src: 'more', dst: '更多', from: 'en', to: 'zh' });
    expect(changedGroups(await createFullBackup(), same)).toContain('workspace');
  });
});
