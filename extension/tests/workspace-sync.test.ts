import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSettings } from '../lib/settings/storage';
import { createDefaultSettings } from '../lib/settings/schema';
import { cloudSyncStatus, reconcileCloudSync, signInCloudSync } from '../lib/sync/cloud-sync';
import { applyWorkspaceItems, FAVORITES_PREFIX, GLOSSARY_PREFIX, STYLE_PREFIX } from '../lib/sync/workspace-items';
import { workspaceStore } from '../lib/workspace/store';
import { Device } from './helpers/sync-device';
import { FakeSyncGitHub } from './helpers/sync-github';

const gistItems = (github: FakeSyncGitHub) => [...github.gists.values()].flatMap(gist =>
  Object.values(gist.files).map(file => JSON.parse(file.content) as { n?: string; v: unknown }));
const gistNames = (github: FakeSyncGitHub) => gistItems(github).flatMap(item => (item.n ? [item.n] : [])).sort();
const fav = (n: number | string) => ({ src: `source ${n}`, dst: `target ${n}`, from: 'en', to: 'zh' });

describe('GitHub sync of workspace data', () => {
  let github: FakeSyncGitHub;
  let a: Device;
  let b: Device;
  beforeEach(() => {
    let tail: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', { locks: { request: vi.fn((_name, _options, run: () => Promise<unknown>) => {
      const result = tail.then(run);
      tail = result.catch(() => undefined);
      return result;
    }) } });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    github = new FakeSyncGitHub();
    vi.stubGlobal('fetch', github.fetch);
    a = new Device('token-a');
    b = new Device('token-b');
    github.tokens.add(a.token).add(b.token);
  });
  afterEach(async () => {
    // Leave the shared database empty for the next test.
    await new Device('cleanup').switchTo();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function startOnA() {
    await a.switchTo();
    await saveSettings({ providers: [createDefaultSettings().providers[0]!] });
    const style = await workspaceStore.styles.create({ name: 'Pirate', emoji: '🏴‍☠️', prompt: 'Talk like a pirate.' });
    const glossary = await workspaceStore.glossaries.create({ name: 'Terms', from: 'en', to: 'zh' });
    await workspaceStore.glossaries.addEntry(glossary.id, { src: 'cache', dst: '缓存' });
    await workspaceStore.glossaries.addEntry(glossary.id, { src: 'token', dst: '令牌' });
    await workspaceStore.favorites.add(fav(1));
    await workspaceStore.history.add({ type: 'text', src: 'private history', dst: 'x', from: 'en', to: 'zh', model: 'm' });
    await signInCloudSync(a.token);
    return { style, glossary };
  }

  it('uploads custom styles, glossaries with entries and favorites, but never history', async () => {
    const { style, glossary } = await startOnA();
    const names = gistNames(github);
    expect(names).toEqual(expect.arrayContaining([`${STYLE_PREFIX}${style.id}`, `${GLOSSARY_PREFIX}${glossary.id}`]));
    expect(names.filter(name => name.startsWith(FAVORITES_PREFIX))).toHaveLength(1);
    expect(JSON.stringify([...github.gists.values()])).not.toContain('private history');
    expect((await cloudSyncStatus()).history![0]!.changes).toEqual(expect.arrayContaining([
      { op: 'upload', kind: 'style', label: 'Pirate' },
      { op: 'upload', kind: 'glossary', label: 'Terms' },
      { op: 'upload', kind: 'favorites' },
    ]));
  });

  it('brings them to a second device, which keeps its own history and documents', async () => {
    const { style, glossary } = await startOnA();
    await b.switchTo();
    await workspaceStore.history.add({ type: 'text', src: 'device b only', dst: 'y', from: 'en', to: 'zh', model: 'm' });
    await signInCloudSync(b.token);
    expect((await workspaceStore.styles.list()).filter(item => !item.builtin)).toEqual([
      expect.objectContaining({ id: style.id, name: 'Pirate', prompt: 'Talk like a pirate.' }),
    ]);
    const glossaries = await workspaceStore.glossaries.list();
    expect(glossaries).toEqual([expect.objectContaining({ id: glossary.id, name: 'Terms', entryCount: 2 })]);
    expect((await workspaceStore.glossaries.resolveEntries(glossary.id)).map(pair => pair.src).sort()).toEqual(['cache', 'token']);
    expect((await workspaceStore.favorites.list()).items.map(item => item.src)).toEqual(['source 1']);
    expect((await workspaceStore.history.list()).items.map(item => item.src)).toEqual(['device b only']);
    expect((await cloudSyncStatus()).history![0]!.changes).toEqual(expect.arrayContaining([{ op: 'download', kind: 'glossary', label: 'Terms' }]));
  });

  it('carries edits and removals to the other device and does not echo them back', async () => {
    const { style, glossary } = await startOnA();
    await b.switchTo();
    await signInCloudSync(b.token);
    await a.switchTo();
    await workspaceStore.styles.update(style.id, { name: 'Pirate 2', prompt: 'Arr.' });
    await workspaceStore.glossaries.remove(glossary.id);
    await reconcileCloudSync();
    expect(gistNames(github).some(name => name.startsWith(GLOSSARY_PREFIX))).toBe(false);

    await b.switchTo();
    await reconcileCloudSync();
    expect((await workspaceStore.styles.list()).find(item => item.id === style.id)).toMatchObject({ name: 'Pirate 2', prompt: 'Arr.' });
    expect(await workspaceStore.glossaries.list()).toEqual([]);
    const patches = github.patches().length;
    await a.switchTo();
    await reconcileCloudSync();
    expect(github.patches()).toHaveLength(patches);
  });

  it('merges favorites both devices added at the same time instead of losing either side', async () => {
    await startOnA();
    await b.switchTo();
    await signInCloudSync(b.token);
    // 16 files and 30 new favorites on each side: some file is certainly changed on both.
    await a.switchTo();
    for (let n = 0; n < 30; n += 1) await workspaceStore.favorites.add(fav(`a${n}`));
    await b.switchTo();
    for (let n = 0; n < 30; n += 1) await workspaceStore.favorites.add(fav(`b${n}`));
    await a.switchTo();
    await reconcileCloudSync();
    await b.switchTo();
    await reconcileCloudSync();
    await a.switchTo();
    await reconcileCloudSync();
    const onA = (await workspaceStore.favorites.list({ pageSize: 100 })).items.map(item => item.src).sort();
    expect(onA).toHaveLength(61);
    await b.switchTo();
    expect((await workspaceStore.favorites.list({ pageSize: 100 })).items.map(item => item.src).sort()).toEqual(onA);
    const history = (await cloudSyncStatus()).history!.flatMap(record => record.changes.filter(change => change.kind === 'favorites'));
    expect(history.length).toBeGreaterThan(0);
  });

  it('leaves a glossary too big for a gist file on this device and says so, while the rest keeps syncing', async () => {
    const { glossary } = await startOnA();
    const big = await workspaceStore.glossaries.create({ name: 'Huge', from: 'en', to: 'zh' });
    const rows = Array.from({ length: 1500 }, (_, n) => `term${n},${'x'.repeat(480)}`).join('\n');
    await workspaceStore.glossaries.importCsv(big.id, rows);
    await reconcileCloudSync();
    expect(gistNames(github)).not.toContain(`${GLOSSARY_PREFIX}${big.id}`);
    expect(gistNames(github)).toContain(`${GLOSSARY_PREFIX}${glossary.id}`);
    expect((await cloudSyncStatus()).skipped).toEqual([{ kind: 'glossary', label: 'Huge' }]);
    expect((await workspaceStore.glossaries.list()).map(item => item.name).sort()).toEqual(['Huge', 'Terms']);

    await workspaceStore.glossaries.remove(big.id);
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).skipped).toBeUndefined();
    // Dropping the oversized glossary never touched the cloud copy of the others.
    expect(gistNames(github)).toContain(`${GLOSSARY_PREFIX}${glossary.id}`);
  });
});

describe('applying cloud workspace items', () => {
  afterEach(async () => { await new Device('cleanup').switchTo(); });

  const style = (id: string, overrides: Record<string, unknown> = {}) =>
    ({ id, name: 'Calm', emoji: '🙂', prompt: 'Be calm.', createdAt: 1, ...overrides });

  it('ignores items that break the limits of this extension', async () => {
    await applyWorkspaceItems(new Map<string, unknown>([
      [`${STYLE_PREFIX}u:ok`, style('u:ok')],
      [`${STYLE_PREFIX}u:long`, style('u:long', { name: 'n'.repeat(21) })],
      [`${STYLE_PREFIX}u:other`, style('u:mismatch')],
      [`${GLOSSARY_PREFIX}g_x`, { g: { id: 'g_x', name: 'Bad language', from: 'xx', to: 'zh', description: '', createdAt: 1 }, e: [] }],
      [`${FAVORITES_PREFIX}ff`, { v: [] }],
    ]));
    expect((await workspaceStore.styles.list()).filter(item => !item.builtin).map(item => item.id)).toEqual(['u:ok']);
    expect(await workspaceStore.glossaries.list()).toEqual([]);
  });

  it('keeps one entry per source term and honors the style limit', async () => {
    const changes = new Map<string, unknown>();
    for (let n = 0; n < 25; n += 1) changes.set(`${STYLE_PREFIX}u:${n}`, style(`u:${n}`));
    changes.set(`${GLOSSARY_PREFIX}g_a`, {
      g: { id: 'g_a', name: 'A', from: 'en', to: 'zh', description: '', createdAt: 1 },
      e: [['e1', 'Cache', '缓存', 1], ['e2', 'cache', '重复', 2], ['e3', 'token', '令牌', 3]],
    });
    await applyWorkspaceItems(changes);
    expect((await workspaceStore.styles.list()).filter(item => !item.builtin)).toHaveLength(20);
    expect((await workspaceStore.glossaries.resolveEntries('g_a')).map(pair => pair.src)).toEqual(['Cache', 'token']);
  });
});
