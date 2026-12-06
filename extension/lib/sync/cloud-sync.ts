import { canonical, sha256 } from '../backup/compare';
import { BackupError } from '../backup/errors';
import { checkPassword } from '../backup/password';
import { getSettings, saveSettings } from '../settings/storage';
import {
  deriveSyncKey, keyMatches, newSalt, open, seal, sealCheck, type SealedValue, type SyncKey,
} from './crypto';
import {
  KEY_ITEM, PROVIDER_PREFIX, SECRET_PREFIX, SYNC_PREFIX,
  itemFits, localItems, settingsFromItems, type SyncItems,
} from './items';

const STATE_KEY = 'tapTranslateCloudSync';
const LOCK_NAME = 'tap-translate-cloud-sync';

export type CloudSyncErrorCode = 'PASSWORD' | 'PASSWORD_LENGTH' | 'LOCK_UNAVAILABLE';
export class CloudSyncError extends Error {
  constructor(readonly code: CloudSyncErrorCode) {
    super(code);
    this.name = 'CloudSyncError';
  }
}

export type CloudSyncFailure = 'QUOTA' | 'DECRYPT' | 'FAILED';

/** What each side looked like when the two last agreed; this is what makes the merge three-way. */
interface Seen { l: string; c: string }
interface CloudSyncState {
  enabled: boolean;
  key?: SyncKey;
  base: Record<string, Seen>;
  lastSyncAt?: number;
  failure?: CloudSyncFailure;
  skipped: number;
}
interface KeyItem { v: 1; salt: string; check: SealedValue }

export interface CloudSyncStatus {
  enabled: boolean;
  /** Another device replaced the passphrase; credentials stay local until it is entered again. */
  locked: boolean;
  cloudHasData: boolean;
  lastSyncAt?: number;
  failure?: CloudSyncFailure;
  skipped: number;
}

async function readState(): Promise<CloudSyncState> {
  const stored = (await chrome.storage.local.get(STATE_KEY))[STATE_KEY] as CloudSyncState | undefined;
  return stored ?? { enabled: false, base: {}, skipped: 0 };
}

function writeState(state: CloudSyncState): Promise<void> {
  return chrome.storage.local.set({ [STATE_KEY]: state });
}

function withSyncLock<T>(run: () => Promise<T>): Promise<T> {
  if (!globalThis.navigator?.locks) throw new CloudSyncError('LOCK_UNAVAILABLE');
  return navigator.locks.request(LOCK_NAME, { mode: 'exclusive' }, run) as Promise<T>;
}

async function readCloud(): Promise<Record<string, unknown>> {
  const all = await chrome.storage.sync.get(null);
  return Object.fromEntries(Object.entries(all).filter(([name]) => name.startsWith(SYNC_PREFIX)));
}

function keyItem(raw: unknown): KeyItem | undefined {
  const item = raw as Partial<KeyItem> | undefined;
  return item && item.v === 1 && typeof item.salt === 'string' && item.check ? item as KeyItem : undefined;
}

async function itemHash(value: unknown): Promise<string> {
  return sha256(new TextEncoder().encode(canonical(value)));
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === undefined || b === undefined ? a === b : canonical(a) === canonical(b);
}

function failureOf(error: unknown): CloudSyncFailure {
  return error instanceof Error && /quota/i.test(error.message) ? 'QUOTA' : 'FAILED';
}

/**
 * Compares this device, the cloud and their last agreed state item by item.
 * An item changed on one side only travels to the other side; changed on both,
 * the cloud copy wins. Writes go through saveSettings so local validation applies.
 */
async function reconcileLocked(state: CloudSyncState): Promise<void> {
  const cloud = await readCloud();
  const cloudKey = keyItem(cloud[KEY_ITEM]);
  const key = state.key;
  const unlocked = Boolean(key) && (!cloudKey || cloudKey.salt === key!.salt);
  // A wiped cloud (browser sync reset) must not wipe this device: upload everything again.
  const cloudEmpty = !Object.keys(cloud).some((name) => name.startsWith(PROVIDER_PREFIX));
  const base = cloudEmpty ? {} : state.base;
  const nextBase: Record<string, Seen> = { ...base };

  const writes: Record<string, unknown> = {};
  const removes: string[] = [];
  const pulls: SyncItems = new Map();
  const pulled = new Set<string>();
  let skipped = 0;
  let decryptFailed = false;
  if (unlocked && !cloudKey) writes[KEY_ITEM] = { v: 1, salt: key!.salt, check: await sealCheck(key!, KEY_ITEM) } satisfies KeyItem;

  const settings = await getSettings();
  const local = localItems(settings);
  const names = new Set([...local.keys(), ...Object.keys(cloud).filter((name) => name !== KEY_ITEM), ...Object.keys(base)]);
  for (const name of names) {
    const secret = name.startsWith(SECRET_PREFIX);
    if (secret && !unlocked) continue;
    const localValue = local.get(name);
    const cloudValue = cloud[name];
    const localHash = localValue === undefined ? '' : await itemHash(localValue);
    const cloudHash = cloudValue === undefined ? '' : await itemHash(cloudValue);
    const seen = base[name] ?? { l: '', c: '' };
    const localChanged = localHash !== seen.l;
    const remoteChanged = cloudHash !== seen.c;
    if (!localChanged && !remoteChanged) continue;

    let remote = cloudValue;
    if (secret && cloudValue !== undefined) {
      try { remote = await open(key!, name, cloudValue as SealedValue); } catch { decryptFailed = true; continue; }
    }
    if (sameValue(remote, localValue)) {
      if (localValue === undefined) delete nextBase[name];
      else nextBase[name] = { l: localHash, c: cloudHash };
      continue;
    }
    if (remoteChanged) {
      pulls.set(name, remote);
      pulled.add(name);
      nextBase[name] = { l: '', c: cloudHash };
    } else if (localValue === undefined) {
      removes.push(name);
      delete nextBase[name];
    } else {
      const wire = secret ? await seal(key!, name, localValue) : localValue;
      if (!itemFits(name, wire)) { skipped += 1; continue; }
      writes[name] = wire;
      nextBase[name] = { l: localHash, c: await itemHash(wire) };
    }
  }

  if (pulled.size) {
    const merged = new Map(local);
    for (const name of pulled) {
      const value = pulls.get(name);
      if (value === undefined) merged.delete(name);
      else merged.set(name, value);
    }
    const saved = await saveSettings(settingsFromItems(merged, settings), { fromSync: true });
    const after = localItems(saved);
    for (const name of pulled) {
      const value = after.get(name);
      if (value === undefined && nextBase[name]!.c === '') delete nextBase[name];
      else nextBase[name] = { l: value === undefined ? '' : await itemHash(value), c: nextBase[name]!.c };
    }
  }
  if (Object.keys(writes).length) await chrome.storage.sync.set(writes);
  if (removes.length) await chrome.storage.sync.remove(removes);
  await writeState({
    ...state, base: nextBase, lastSyncAt: Date.now(), skipped,
    failure: decryptFailed ? 'DECRYPT' : undefined,
  });
}

/** Never throws: sync trouble is recorded for the settings page and must not fail a local save. */
export async function reconcileCloudSync(): Promise<void> {
  try {
    if (!(await readState()).enabled) return;
    await withSyncLock(async () => {
      const state = await readState();
      if (!state.enabled) return;
      try { await reconcileLocked(state); }
      catch (error) {
        console.warn('[TapTranslate] cloud sync failed:', error);
        await writeState({ ...(await readState()), failure: failureOf(error) });
      }
    });
  } catch (error) {
    console.warn('[TapTranslate] cloud sync unavailable:', error);
  }
}

function assertPassphrase(passphrase: string): void {
  try { checkPassword(passphrase); }
  catch (error) {
    if (error instanceof BackupError) throw new CloudSyncError('PASSWORD_LENGTH');
    throw error;
  }
}

/**
 * Starts sync, or re-enters the passphrase after another device changed it.
 * With reset, a new passphrase replaces the cloud credentials; the old ones cannot be recovered.
 */
export async function enableCloudSync(passphrase: string, options: { reset?: boolean } = {}): Promise<void> {
  assertPassphrase(passphrase);
  await withSyncLock(async () => {
    const cloud = await readCloud();
    const cloudKey = keyItem(cloud[KEY_ITEM]);
    const previous = await readState();
    let key: SyncKey;
    let base = previous.base;
    if (cloudKey && !options.reset) {
      key = await deriveSyncKey(passphrase, cloudKey.salt);
      if (!(await keyMatches(key, KEY_ITEM, cloudKey.check))) throw new CloudSyncError('PASSWORD');
    } else {
      key = await deriveSyncKey(passphrase, newSalt());
      const staleSecrets = Object.keys(cloud).filter((name) => name.startsWith(SECRET_PREFIX));
      if (staleSecrets.length) await chrome.storage.sync.remove(staleSecrets);
      await chrome.storage.sync.set({ [KEY_ITEM]: { v: 1, salt: key.salt, check: await sealCheck(key, KEY_ITEM) } satisfies KeyItem });
      base = Object.fromEntries(Object.entries(base).filter(([name]) => !name.startsWith(SECRET_PREFIX)));
    }
    await reconcileLocked({ ...previous, enabled: true, key, base, failure: undefined });
  });
}

/** Leaves the cloud copy and this device's settings untouched. */
export function disableCloudSync(): Promise<void> {
  return withSyncLock(() => writeState({ enabled: false, base: {}, skipped: 0 }));
}

export async function cloudSyncStatus(): Promise<CloudSyncStatus> {
  const [state, cloud] = await Promise.all([readState(), readCloud()]);
  const cloudKey = keyItem(cloud[KEY_ITEM]);
  return {
    enabled: state.enabled,
    locked: state.enabled && (!state.key || (cloudKey !== undefined && cloudKey.salt !== state.key.salt)),
    cloudHasData: cloudKey !== undefined,
    lastSyncAt: state.lastSyncAt,
    failure: state.failure,
    skipped: state.skipped,
  };
}
