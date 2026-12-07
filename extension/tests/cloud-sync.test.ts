import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSettings, saveSettings } from '../lib/settings/storage';
import { createDefaultSettings } from '../lib/settings/schema';
import {
  cloudSyncStatus, reconcileCloudSync, scheduleCloudSync, signInCloudSync, signOutCloudSync, SYNC_ALARM,
} from '../lib/sync/cloud-sync';
import { SYNC_GIST_DESCRIPTION, SyncGist } from '../lib/sync/gist-store';
import { FakeSyncGitHub } from './helpers/sync-github';
import { mockChromeStorage } from './helpers/settings-storage';

/** One browser profile: its own storage and alarms, its own GitHub token. */
class Device {
  private local: Record<string, unknown> = {};
  private storage?: ReturnType<typeof mockChromeStorage>;
  alarms = new Map<string, unknown>();
  constructor(readonly token: string) {}
  use(): void {
    if (this.storage) this.local = Object.fromEntries(this.storage.local);
    this.storage = mockChromeStorage({ local: this.local });
    Object.assign(chrome, {
      runtime: {},
      permissions: { contains: vi.fn(async () => true), request: vi.fn(async () => true) },
      alarms: {
        get: vi.fn(async (name: string) => this.alarms.get(name)),
        create: vi.fn(async (name: string, info: unknown) => { this.alarms.set(name, info); }),
        clear: vi.fn(async (name: string) => this.alarms.delete(name)),
      },
    });
  }
}

function provider(overrides: Record<string, unknown> = {}) {
  return { ...createDefaultSettings().providers[0]!, apiKey: 'sk-secret-key', customHeaders: { Authorization: 'Bearer header-secret' }, ...overrides };
}
const rule = (host: string) => ({ host, ignore: ['.ad'] });
const bodyText = (github: FakeSyncGitHub) => JSON.stringify(github.calls.map(call => call.body ?? null));
const gistItems = (github: FakeSyncGitHub) => [...github.gists.values()].flatMap(gist =>
  Object.values(gist.files).map(file => JSON.parse(file.content) as { n?: string; v: unknown }));
const gistNames = (github: FakeSyncGitHub) => gistItems(github).flatMap(item => (item.n ? [item.n] : [])).sort();

describe('GitHub sync', () => {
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
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function startOnA() {
    a.use();
    await saveSettings({ providers: [provider()], siteContentRules: [rule('example.com')] });
    await signInCloudSync(a.token);
  }

  it('does nothing with GitHub until the user signs in', async () => {
    a.use();
    await saveSettings({ providers: [provider()], siteContentRules: [rule('example.com')] });
    await reconcileCloudSync();
    expect(github.calls).toEqual([]);
    expect(await cloudSyncStatus()).toMatchObject({ enabled: false });
  });

  it('creates one secret gist on the first device with every provider, rule and credential', async () => {
    await startOnA();
    const id = (await getSettings()).providers[0]!.id;
    expect([...github.gists.values()]).toHaveLength(1);
    const gist = [...github.gists.values()][0]!;
    expect(gist).toMatchObject({ public: false, description: SYNC_GIST_DESCRIPTION });
    expect(gistNames(github)).toEqual(['tt.a', `tt.p.${id}`, 'tt.r.example.com'].sort());
    const stored = gistItems(github).find(item => item.n === `tt.p.${id}`)!.v as { v: Record<string, unknown> };
    expect(stored.v).toMatchObject({ apiKey: 'sk-secret-key', customHeaders: { Authorization: 'Bearer header-secret' } });
    expect(await cloudSyncStatus()).toMatchObject({ enabled: true, login: 'octo', failure: undefined });
  });

  it('names files by hash so any provider id is safe, and never uploads the token', async () => {
    a.use();
    await saveSettings({ providers: [provider({ id: 'weird/id with spaces' })] });
    await signInCloudSync(a.token);
    const files = Object.keys([...github.gists.values()][0]!.files);
    expect(files.every(name => name === 'tt.meta.json' || /^tt-[0-9a-f]{32}\.json$/.test(name))).toBe(true);
    expect(JSON.stringify([...github.gists.values()])).not.toContain(a.token);
  });

  it('lets a second device find the gist and receive providers, rules and credentials', async () => {
    await startOnA();
    b.use();
    await signInCloudSync(b.token);
    const settings = await getSettings();
    expect(settings.providers[0]).toMatchObject({ apiKey: 'sk-secret-key', customHeaders: { Authorization: 'Bearer header-secret' } });
    expect(settings.siteContentRules).toEqual([rule('example.com')]);
    expect(github.gists.size).toBe(1);
  });

  it('uploads only what changed and does not echo applied changes back', async () => {
    await startOnA();
    await saveSettings({ siteContentRules: [rule('example.com'), rule('news.test')] });
    await reconcileCloudSync();
    const patches = github.patches();
    expect(patches).toHaveLength(2);
    const files = Object.values(patches.at(-1)!.body!.files!);
    expect(files).toHaveLength(1);
    expect(JSON.parse(files[0]!.content)).toMatchObject({ n: 'tt.r.news.test' });

    b.use();
    await signInCloudSync(b.token);
    const before = github.patches().length;
    await reconcileCloudSync();
    expect((await getSettings()).siteContentRules.map(item => item.host)).toEqual(['example.com', 'news.test']);
    a.use();
    await reconcileCloudSync();
    expect(github.patches()).toHaveLength(before);
  });

  it('propagates a deletion to the other device', async () => {
    await startOnA();
    b.use();
    await signInCloudSync(b.token);
    a.use();
    await saveSettings({ siteContentRules: [] });
    await reconcileCloudSync();
    expect(gistNames(github)).not.toContain('tt.r.example.com');
    b.use();
    await reconcileCloudSync();
    expect((await getSettings()).siteContentRules).toEqual([]);
  });

  it('keeps edits to different items from both devices and lets the cloud win for the same item', async () => {
    await startOnA();
    b.use();
    await signInCloudSync(b.token);
    a.use();
    await saveSettings({ siteContentRules: [rule('example.com'), rule('from-a.test')] });
    b.use();
    await saveSettings({ siteContentRules: [{ host: 'example.com', ignore: ['.b-edit'] }, rule('from-b.test')] });
    a.use();
    await reconcileCloudSync();
    b.use();
    await reconcileCloudSync();
    const rules = (await getSettings()).siteContentRules;
    expect(rules.map(item => item.host).sort()).toEqual(['example.com', 'from-a.test', 'from-b.test']);
    expect(rules.find(item => item.host === 'example.com')!.ignore).toEqual(['.b-edit']);
  });

  it('never uploads an API key the user chose not to persist, and keeps the local one on pull', async () => {
    a.use();
    await saveSettings({ providers: [provider({ persistApiKey: false })] });
    await signInCloudSync(a.token);
    expect(bodyText(github)).not.toContain('sk-secret-key');
    expect(JSON.stringify([...github.gists.values()])).not.toContain('sk-secret-key');
    const id = (await getSettings()).providers[0]!.id;
    expect(gistNames(github)).toContain(`tt.p.${id}`);
  });

  it('uploads everything again when the gist was deleted, without touching local settings', async () => {
    await startOnA();
    github.gists.clear();
    await reconcileCloudSync();
    expect(github.gists.size).toBe(1);
    expect(gistNames(github)).toContain('tt.r.example.com');
    expect((await getSettings()).siteContentRules).toEqual([rule('example.com')]);
    expect((await cloudSyncStatus()).failure).toBeUndefined();
  });

  it('picks the oldest sync gist and removes the duplicate a racing device created', async () => {
    const older = github.add(SYNC_GIST_DESCRIPTION, { 'tt.meta.json': { content: '{"v":1}' } });
    github.add('someone elses notes', { 'a.txt': { content: 'x' } });
    github.add(SYNC_GIST_DESCRIPTION, { 'tt.meta.json': { content: '{"v":1}' } }, true);
    const store = new SyncGist(a.token);
    a.use();
    expect(await store.find()).toBe(older);
    const created = await store.create();
    expect(created).toBe(older);
    expect([...github.gists.values()].filter(gist => gist.description === SYNC_GIST_DESCRIPTION && !gist.public)).toHaveLength(1);
  });

  it('records a rejected token, stops asking GitHub, and recovers after signing in again', async () => {
    await startOnA();
    github.tokens.delete(a.token);
    await saveSettings({ siteContentRules: [rule('example.com'), rule('later.test')] });
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).failure).toBe('AUTH');
    expect((await getSettings()).siteContentRules).toHaveLength(2);
    const requests = github.calls.length;
    await reconcileCloudSync();
    expect(github.calls).toHaveLength(requests);

    github.tokens.add('token-a2');
    await signInCloudSync('token-a2');
    expect((await cloudSyncStatus()).failure).toBeUndefined();
    expect(gistNames(github)).toContain('tt.r.later.test');
  });

  it('treats a 403 as passing while the token still works, and asks to sign in only after repeated refusals', async () => {
    await startOnA();
    // A save starts its own background sync; let it finish so the injected 403 hits the sync under test.
    await saveSettings({ siteContentRules: [rule('example.com'), rule('limited.test')] });
    await reconcileCloudSync();
    expect(gistNames(github)).toContain('tt.r.limited.test');

    github.failWith.push(403);
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).failure).toBe('FAILED');
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).failure).toBeUndefined();

    for (const expected of ['FAILED', 'FAILED', 'AUTH']) {
      github.failWith.push(403, 403);
      await reconcileCloudSync();
      expect((await cloudSyncStatus()).failure).toBe(expected);
    }
    const requests = github.calls.length;
    await reconcileCloudSync();
    expect(github.calls).toHaveLength(requests);
  });

  it('counts a 403 followed by a rejected token as a dead sign-in right away', async () => {
    await startOnA();
    await saveSettings({ siteContentRules: [rule('example.com'), rule('revoked.test')] });
    await reconcileCloudSync();
    github.failWith.push(403);
    const real = github.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const response = await real(input, init);
      if (response.status === 403) github.tokens.delete(a.token);
      return response;
    });
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).failure).toBe('AUTH');
  });

  it('records the last ten syncs that moved something, with what went each way', async () => {
    await startOnA();
    const first = (await cloudSyncStatus()).history!;
    expect(first).toHaveLength(1);
    const id = (await getSettings()).providers[0]!;
    expect(first[0]!.changes).toEqual(expect.arrayContaining([
      { op: 'upload', kind: 'provider', label: id.name },
      { op: 'upload', kind: 'rule', label: 'example.com' },
      { op: 'upload', kind: 'active' },
    ]));

    await reconcileCloudSync();
    expect((await cloudSyncStatus()).history).toHaveLength(1);

    b.use();
    await signInCloudSync(b.token);
    expect((await cloudSyncStatus()).history![0]!.changes).toEqual(expect.arrayContaining([
      { op: 'download', kind: 'rule', label: 'example.com' },
    ]));

    a.use();
    await saveSettings({ siteContentRules: [] });
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).history![0]!.changes).toEqual([{ op: 'removeCloud', kind: 'rule', label: 'example.com' }]);
    b.use();
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).history![0]!.changes).toEqual([{ op: 'removeLocal', kind: 'rule', label: 'example.com' }]);

    a.use();
    for (let i = 0; i < 12; i += 1) {
      await saveSettings({ siteContentRules: [rule(`n${i}.test`)] });
      await reconcileCloudSync();
    }
    const history = (await cloudSyncStatus()).history!;
    expect(history).toHaveLength(10);
    expect(history[0]!.changes).toEqual(expect.arrayContaining([{ op: 'upload', kind: 'rule', label: 'n11.test' }]));
    await signOutCloudSync();
    expect((await cloudSyncStatus()).history).toBeUndefined();
  });

  it('keeps saving locally when GitHub is unreachable and catches up on the next sync', async () => {
    await startOnA();
    github.failWith.push(500, 500);
    await saveSettings({ siteContentRules: [rule('example.com'), rule('offline.test')] });
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).failure).toBe('FAILED');
    expect((await getSettings()).siteContentRules).toHaveLength(2);
    await reconcileCloudSync();
    expect((await cloudSyncStatus()).failure).toBeUndefined();
    expect(gistNames(github)).toContain('tt.r.offline.test');
  });

  it('signs out by forgetting the token while leaving the gist and local settings alone', async () => {
    await startOnA();
    await signOutCloudSync();
    expect(await cloudSyncStatus()).toEqual({ enabled: false, login: undefined, lastSyncAt: undefined, failure: undefined });
    expect(github.gists.size).toBe(1);
    expect(a.alarms.has(SYNC_ALARM)).toBe(false);
    const requests = github.calls.length;
    await saveSettings({ siteContentRules: [] });
    await reconcileCloudSync();
    expect(github.calls).toHaveLength(requests);
    expect((await chrome.storage.local.get(null))['tapTranslateCloudSync']).toEqual({ enabled: false, base: {} });
  });

  it('can delete the cloud gist on sign out and stays signed in when deleting fails', async () => {
    await startOnA();
    github.failWith.push(500);
    await expect(signOutCloudSync({ deleteCloud: true })).rejects.toThrow();
    expect((await cloudSyncStatus()).enabled).toBe(true);
    expect(github.gists.size).toBe(1);
    await signOutCloudSync({ deleteCloud: true });
    expect((await cloudSyncStatus()).enabled).toBe(false);
    expect(github.gists.size).toBe(0);
  });

  it('schedules a five minute alarm once and repairs it after a browser restart', async () => {
    await startOnA();
    expect(a.alarms.get(SYNC_ALARM)).toEqual({ periodInMinutes: 5 });
    await scheduleCloudSync();
    expect(chrome.alarms.create).toHaveBeenCalledTimes(1);
    a.alarms.clear();
    await scheduleCloudSync();
    expect(a.alarms.get(SYNC_ALARM)).toEqual({ periodInMinutes: 5 });
  });
});
