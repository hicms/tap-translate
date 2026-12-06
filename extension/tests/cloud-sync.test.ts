import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSettings, saveSettings } from '../lib/settings/storage';
import { createDefaultSettings } from '../lib/settings/schema';
import {
  cloudSyncStatus, CloudSyncError, disableCloudSync, enableCloudSync, reconcileCloudSync,
} from '../lib/sync/cloud-sync';
import { mockChromeStorage } from './helpers/settings-storage';

const PASSPHRASE = 'correct horse battery';
const NEW_PASSPHRASE = 'another staple passphrase';

/** One browser profile: its own local and session storage, sharing the signed-in account's sync storage. */
class Device {
  private local: Record<string, unknown> = {};
  private session: Record<string, unknown> = {};
  private storage?: ReturnType<typeof mockChromeStorage>;
  constructor(private readonly cloud: Map<string, unknown>) {}
  use(): void {
    this.leave();
    this.storage = mockChromeStorage({ syncStore: this.cloud, local: this.local, session: this.session });
  }
  private leave(): void {
    if (!this.storage) return;
    this.local = Object.fromEntries(this.storage.local);
    this.session = Object.fromEntries(this.storage.session);
  }
}

function provider(overrides: Record<string, unknown> = {}) {
  return { ...createDefaultSettings().providers[0]!, apiKey: 'sk-secret-key', customHeaders: { Authorization: 'Bearer header-secret' }, ...overrides };
}
const cloudNames = (cloud: Map<string, unknown>) => [...cloud.keys()].filter((name) => name.startsWith('tt.')).sort();
const syncWrites = () => [
  ...vi.mocked(chrome.storage.sync.set).mock.calls.flatMap(([patch]) => Object.keys(patch)),
  ...vi.mocked(chrome.storage.sync.remove).mock.calls.flatMap(([keys]) => (Array.isArray(keys) ? keys : [keys])),
].filter((name) => name.startsWith('tt.'));

describe('cloud sync', () => {
  let cloud: Map<string, unknown>;
  let a: Device;
  let b: Device;
  beforeEach(() => {
    vi.stubGlobal('navigator', { locks: { request: vi.fn(async (_name, _options, run) => run({})) } });
    cloud = new Map();
    a = new Device(cloud);
    b = new Device(cloud);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function startOnA() {
    a.use();
    await saveSettings({ providers: [provider()], siteContentRules: [{ host: 'example.com', ignore: ['.ad'] }] });
    await enableCloudSync(PASSPHRASE);
  }

  it('writes nothing to the cloud until it is turned on', async () => {
    a.use();
    await saveSettings({ providers: [provider()], siteContentRules: [{ host: 'example.com', ignore: ['.ad'] }] });
    expect(cloudNames(cloud)).toEqual([]);
    expect((await cloudSyncStatus()).enabled).toBe(false);
  });

  it('uploads one item per provider and rule and never exposes credentials in the clear', async () => {
    await startOnA();
    const id = (await getSettings()).providers[0]!.id;
    expect(cloudNames(cloud)).toEqual(['tt.a', 'tt.k', `tt.p.${id}`, 'tt.r.example.com', `tt.s.${id}`]);
    const stored = JSON.stringify([...cloud]);
    expect(stored).not.toContain('sk-secret-key');
    expect(stored).not.toContain('header-secret');
    expect(cloud.get(`tt.s.${id}`)).toEqual({ iv: expect.any(String), ct: expect.any(String) });
  });

  it('lets a second device join with the passphrase and receive providers, rules and credentials', async () => {
    await startOnA();
    b.use();
    await enableCloudSync(PASSPHRASE);
    const settings = await getSettings();
    expect(settings.providers[0]).toMatchObject({ apiKey: 'sk-secret-key', customHeaders: { Authorization: 'Bearer header-secret' } });
    expect(settings.siteContentRules).toEqual([{ host: 'example.com', ignore: ['.ad'] }]);
    expect(settings.activeProviderId).toBe(settings.providers[0]!.id);
    expect(await cloudSyncStatus()).toMatchObject({ enabled: true, locked: false });
  });

  it('rejects a wrong or too short passphrase without changing this device', async () => {
    await startOnA();
    b.use();
    const before = await getSettings();
    await expect(enableCloudSync('definitely not it')).rejects.toMatchObject({ code: 'PASSWORD' });
    await expect(enableCloudSync('short')).rejects.toBeInstanceOf(CloudSyncError);
    await expect(enableCloudSync('short')).rejects.toMatchObject({ code: 'PASSWORD_LENGTH' });
    expect((await cloudSyncStatus()).enabled).toBe(false);
    expect(await getSettings()).toEqual(before);
  });

  it('sends only changed items and carries edits and deletions to the other device', async () => {
    await startOnA();
    b.use();
    await enableCloudSync(PASSPHRASE);
    vi.mocked(chrome.storage.sync.set).mockClear();
    vi.mocked(chrome.storage.sync.remove).mockClear();
    await saveSettings({ siteContentRules: [{ host: 'example.com', ignore: ['.ad', '.promo'] }] });
    expect(syncWrites()).toEqual(['tt.r.example.com']);

    a.use();
    await reconcileCloudSync();
    expect((await getSettings()).siteContentRules).toEqual([{ host: 'example.com', ignore: ['.ad', '.promo'] }]);

    b.use();
    await saveSettings({ siteContentRules: [] });
    expect(cloud.has('tt.r.example.com')).toBe(false);
    a.use();
    await reconcileCloudSync();
    expect((await getSettings()).siteContentRules).toEqual([]);
  });

  it('does nothing when there is nothing new, so its own writes do not echo', async () => {
    await startOnA();
    vi.mocked(chrome.storage.sync.set).mockClear();
    vi.mocked(chrome.storage.sync.remove).mockClear();
    await reconcileCloudSync();
    await reconcileCloudSync();
    expect(syncWrites()).toEqual([]);
  });

  it('keeps the cloud copy of an item changed on both sides and the local change of every other item', async () => {
    await startOnA();
    b.use();
    await enableCloudSync(PASSPHRASE);
    cloud.set('tt.r.example.com', { o: 0, v: { host: 'example.com', ignore: ['.from-cloud'] } });
    await saveSettings({ siteContentRules: [{ host: 'example.com', ignore: ['.local'] }, { host: 'other.com', ignore: ['.x'] }] });
    const rules = (await getSettings()).siteContentRules;
    expect(rules).toEqual([{ host: 'example.com', ignore: ['.from-cloud'] }, { host: 'other.com', ignore: ['.x'] }]);
    expect(cloud.has('tt.r.other.com')).toBe(true);
  });

  it('never uploads a key the user chose not to keep', async () => {
    a.use();
    await saveSettings({ providers: [provider({ persistApiKey: false, customHeaders: {} })] });
    await enableCloudSync(PASSPHRASE);
    expect(cloudNames(cloud).some((name) => name.startsWith('tt.s.'))).toBe(false);
    expect(JSON.stringify([...cloud])).not.toContain('sk-secret-key');
  });

  it('skips an item over the per-item quota and still syncs the rest', async () => {
    a.use();
    const huge = { host: 'big.example', content: Array.from({ length: 5 }, (_, i) => `${i}${'a'.repeat(1900)}`) };
    await saveSettings({ siteContentRules: [huge, { host: 'small.example', ignore: ['.ad'] }] });
    await enableCloudSync(PASSPHRASE);
    expect(cloud.has('tt.r.big.example')).toBe(false);
    expect(cloud.has('tt.r.small.example')).toBe(true);
    expect((await cloudSyncStatus()).skipped).toBe(1);
    expect((await getSettings()).siteContentRules).toHaveLength(2);
  });

  it('keeps saving locally and reports the failure when the cloud quota is exceeded', async () => {
    await startOnA();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const set = vi.mocked(chrome.storage.sync.set).getMockImplementation()!;
    vi.mocked(chrome.storage.sync.set).mockImplementation(async (patch) => {
      if (Object.keys(patch).some((name) => name.startsWith('tt.'))) throw new Error('QUOTA_BYTES quota exceeded');
      return (set as unknown as (patch: object) => Promise<void>)(patch);
    });
    const saved = await saveSettings({ siteContentRules: [{ host: 'example.com', ignore: ['.new'] }] });
    expect(saved.siteContentRules).toEqual([{ host: 'example.com', ignore: ['.new'] }]);
    expect((await getSettings()).siteContentRules).toEqual(saved.siteContentRules);
    expect((await cloudSyncStatus()).failure).toBe('QUOTA');
  });

  it('locks credentials after another device resets the passphrase, and unlocks with the new one', async () => {
    await startOnA();
    b.use();
    await enableCloudSync(PASSPHRASE);
    a.use();
    await enableCloudSync(NEW_PASSPHRASE, { reset: true });

    b.use();
    expect(await cloudSyncStatus()).toMatchObject({ enabled: true, locked: true });
    await saveSettings({ siteContentRules: [{ host: 'example.com', ignore: ['.b-edit'] }] });
    expect(cloud.get('tt.r.example.com')).toMatchObject({ v: { ignore: ['.b-edit'] } });
    expect((await getSettings()).providers[0]!.apiKey).toBe('sk-secret-key');
    await expect(enableCloudSync(PASSPHRASE)).rejects.toMatchObject({ code: 'PASSWORD' });

    await enableCloudSync(NEW_PASSPHRASE);
    expect(await cloudSyncStatus()).toMatchObject({ enabled: true, locked: false });
    expect((await getSettings()).providers[0]!.apiKey).toBe('sk-secret-key');
  });

  it('uploads again instead of erasing this device when the cloud was wiped', async () => {
    await startOnA();
    cloud.clear();
    await reconcileCloudSync();
    expect((await getSettings()).providers[0]!.apiKey).toBe('sk-secret-key');
    expect(cloudNames(cloud)).toContain('tt.k');
    expect(cloudNames(cloud).some((name) => name.startsWith('tt.p.'))).toBe(true);
  });

  it('stops uploading after it is turned off and leaves local settings as they are', async () => {
    await startOnA();
    await disableCloudSync();
    const before = cloudNames(cloud);
    await saveSettings({ siteContentRules: [{ host: 'example.com', ignore: ['.later'] }] });
    expect(cloudNames(cloud)).toEqual(before);
    expect((await cloudSyncStatus()).enabled).toBe(false);
    expect((await getSettings()).providers[0]!.apiKey).toBe('sk-secret-key');
  });

  it('still saves when this browser cannot coordinate locks', async () => {
    await startOnA();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('navigator', {});
    const saved = await saveSettings({ siteContentRules: [{ host: 'example.com', ignore: ['.offline'] }] });
    expect(saved.siteContentRules).toEqual([{ host: 'example.com', ignore: ['.offline'] }]);
  });
});
