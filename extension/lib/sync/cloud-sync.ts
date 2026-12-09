import { canonical, sha256 } from '../backup/compare';
import { BackupError } from '../backup/errors';
import { getSettings, saveSettings } from '../settings/storage';
import { SyncGist } from './gist-store';
import { ACTIVE_ITEM, localItems, PROVIDER_PREFIX, RULE_PREFIX, settingsFromItems, type SyncItems } from './items';
import {
  applyWorkspaceItems, FAVORITES_PREFIX, GLOSSARY_PREFIX, isWorkspaceItem, mergeWorkspaceConflict, readWorkspaceItems,
  STYLE_PREFIX, type SyncSkip,
} from './workspace-items';

const STATE_KEY = 'tapTranslateCloudSync';
const LOCK_NAME = 'tap-translate-cloud-sync';
export const SYNC_ALARM = 'tap-translate-cloud-sync';
const SYNC_PERIOD_MINUTES = 5;

/** AUTH: GitHub rejected the token, so the user must sign in again. */
export type CloudSyncFailure = 'AUTH' | 'PERMISSION' | 'FAILED';

/** GitHub also answers 403 for limits that pass; only this many in a row are blamed on the sign-in. */
const FORBIDDEN_LIMIT = 3;
const HISTORY_LIMIT = 10;
const CHANGES_PER_RECORD = 30;

export type SyncOp = 'upload' | 'download' | 'removeCloud' | 'removeLocal';
export interface SyncChange { op: SyncOp; kind: 'provider' | 'active' | 'rule' | 'style' | 'glossary' | 'favorites'; label?: string }
/** One sync that moved something: what went to the cloud and what came back. */
export interface SyncRecord { at: number; changes: SyncChange[]; more?: number }

/** What each side looked like when the two last agreed; this is what makes the merge three-way. */
interface Seen { l: string; c: string }
interface CloudSyncState {
  enabled: boolean;
  /** Stays on this device only; it is never part of the synced data. */
  token?: string;
  login?: string;
  gistId?: string;
  base: Record<string, Seen>;
  lastSyncAt?: number;
  failure?: CloudSyncFailure;
  /** Consecutive syncs refused with 403 while the token still looked valid. */
  forbidden?: number;
  history?: SyncRecord[];
  /** Workspace data left out of the last sync because it did not fit in a gist file. */
  skipped?: SyncSkip[];
}

export interface CloudSyncStatus {
  enabled: boolean;
  login?: string;
  lastSyncAt?: number;
  failure?: CloudSyncFailure;
  history?: SyncRecord[];
  skipped?: SyncSkip[];
}

async function readState(): Promise<CloudSyncState> {
  const stored = (await chrome.storage.local.get(STATE_KEY))[STATE_KEY] as CloudSyncState | undefined;
  return stored ?? { enabled: false, base: {} };
}

function writeState(state: CloudSyncState): Promise<void> {
  return chrome.storage.local.set({ [STATE_KEY]: state });
}

function withSyncLock<T>(run: () => Promise<T>): Promise<T> {
  if (!globalThis.navigator?.locks) throw new Error('Web Locks are unavailable');
  return navigator.locks.request(LOCK_NAME, { mode: 'exclusive' }, run) as Promise<T>;
}

async function itemHash(value: unknown): Promise<string> {
  return sha256(new TextEncoder().encode(canonical(value)));
}

function sameValue(a: unknown, b: unknown): boolean {
  return a === undefined || b === undefined ? a === b : canonical(a) === canonical(b);
}

function failureOf(error: unknown): CloudSyncFailure {
  if (error instanceof BackupError) {
    if (error.code === 'TOKEN') return 'AUTH';
    if (error.code === 'PERMISSION') return 'PERMISSION';
  }
  return 'FAILED';
}

/**
 * A 403 is not proof of a dead token: secondary rate limits answer it too. Ask GitHub
 * whether the token still works and keep retrying; only a 401 or a run of refusals
 * sends the user back to sign in.
 */
async function failureAfter(state: CloudSyncState, error: unknown): Promise<{ failure: CloudSyncFailure; forbidden?: number }> {
  if (!(error instanceof BackupError && error.code === 'FORBIDDEN')) return { failure: failureOf(error), forbidden: state.forbidden };
  try { await new SyncGist(state.token!).login(); }
  catch (probe) {
    if (probe instanceof BackupError && probe.code === 'TOKEN') return { failure: 'AUTH' };
    if (!(probe instanceof BackupError && probe.code === 'FORBIDDEN')) return { failure: 'FAILED', forbidden: state.forbidden };
  }
  const forbidden = (state.forbidden ?? 0) + 1;
  return { failure: forbidden >= FORBIDDEN_LIMIT ? 'AUTH' : 'FAILED', forbidden };
}

function describeChange(op: SyncOp, name: string, value: unknown): SyncChange | undefined {
  if (name === ACTIVE_ITEM) return { op, kind: 'active' };
  if (name.startsWith(PROVIDER_PREFIX)) {
    const label = (value as { v?: { name?: unknown } } | undefined)?.v?.name;
    return { op, kind: 'provider', label: typeof label === 'string' && label ? label : name.slice(PROVIDER_PREFIX.length) };
  }
  if (name.startsWith(RULE_PREFIX)) return { op, kind: 'rule', label: name.slice(RULE_PREFIX.length) };
  if (name.startsWith(STYLE_PREFIX)) {
    const label = (value as { name?: unknown } | undefined)?.name;
    return { op, kind: 'style', label: typeof label === 'string' && label ? label : name.slice(STYLE_PREFIX.length) };
  }
  if (name.startsWith(GLOSSARY_PREFIX)) {
    const label = (value as { g?: { name?: unknown } } | undefined)?.g?.name;
    return { op, kind: 'glossary', label: typeof label === 'string' && label ? label : name.slice(GLOSSARY_PREFIX.length) };
  }
  if (name.startsWith(FAVORITES_PREFIX)) return { op, kind: 'favorites' };
  return undefined;
}

function withHistory(history: SyncRecord[] | undefined, changes: SyncChange[]): SyncRecord[] | undefined {
  if (!changes.length) return history;
  const record: SyncRecord = { at: Date.now(), changes: changes.slice(0, CHANGES_PER_RECORD) };
  if (changes.length > CHANGES_PER_RECORD) record.more = changes.length - CHANGES_PER_RECORD;
  return [record, ...(history ?? [])].slice(0, HISTORY_LIMIT);
}

/** Finds this account's sync gist, creating it on the first device. */
async function locateGist(store: SyncGist, state: CloudSyncState): Promise<{ id: string; items: SyncItems; fresh: boolean }> {
  if (state.gistId) {
    try { return { id: state.gistId, items: await store.read(state.gistId), fresh: false }; }
    catch (error) { if (!(error instanceof BackupError && error.code === 'NOT_FOUND')) throw error; }
  }
  const id = (await store.find()) ?? await store.create();
  return { id, items: await store.read(id), fresh: true };
}

/**
 * Compares this device, the cloud and their last agreed state item by item.
 * An item changed on one side only travels to the other side; changed on both,
 * the cloud copy wins. Writes go through saveSettings so local validation applies.
 */
async function reconcileLocked(state: CloudSyncState): Promise<void> {
  const store = new SyncGist(state.token!);
  const { id: gistId, items: cloud, fresh } = await locateGist(store, state);
  // A new or emptied cloud must not wipe this device: upload everything again.
  const base = fresh || cloud.size === 0 ? {} : state.base;
  const nextBase: Record<string, Seen> = { ...base };

  const writes: SyncItems = new Map();
  const removes: string[] = [];
  const pulls: SyncItems = new Map();
  const pulled = new Set<string>();
  const pullChanges: SyncChange[] = [];
  const pushChanges: SyncChange[] = [];
  const note = (list: SyncChange[], op: SyncOp, name: string, value: unknown) => {
    const change = describeChange(op, name, value);
    // Favorites are spread over several files; the history names them once.
    if (change && !(change.kind === 'favorites' && list.some((item) => item.kind === 'favorites' && item.op === op))) list.push(change);
  };

  const settings = await getSettings();
  const workspace = await readWorkspaceItems();
  const local = new Map([...localItems(settings), ...(workspace?.items ?? [])]);
  const names = new Set([...local.keys(), ...cloud.keys(), ...Object.keys(base)]);
  for (const name of names) {
    // Workspace data that cannot be read, or is too big for a gist file, sits this round out untouched.
    if (isWorkspaceItem(name) && (!workspace || workspace.skippedNames.has(name))) continue;
    const localValue = local.get(name);
    const cloudValue = cloud.get(name);
    const localHash = localValue === undefined ? '' : await itemHash(localValue);
    const cloudHash = cloudValue === undefined ? '' : await itemHash(cloudValue);
    const seen = base[name] ?? { l: '', c: '' };
    const localChanged = localHash !== seen.l;
    const remoteChanged = cloudHash !== seen.c;
    if (!localChanged && !remoteChanged) continue;

    const same = sameValue(cloudValue, localValue);
    const merged = !same && localChanged && remoteChanged ? mergeWorkspaceConflict(name, localValue, cloudValue) : undefined;
    if (same) {
      if (localValue === undefined) delete nextBase[name];
      else nextBase[name] = { l: localHash, c: cloudHash };
    } else if (merged !== undefined) {
      const mergedHash = await itemHash(merged);
      if (!sameValue(merged, localValue)) {
        pulls.set(name, merged);
        pulled.add(name);
        note(pullChanges, 'download', name, merged);
      }
      if (!sameValue(merged, cloudValue)) {
        writes.set(name, merged);
        note(pushChanges, 'upload', name, merged);
      }
      nextBase[name] = { l: pulled.has(name) ? '' : mergedHash, c: mergedHash };
    } else if (remoteChanged) {
      pulls.set(name, cloudValue);
      pulled.add(name);
      note(pullChanges, cloudValue === undefined ? 'removeLocal' : 'download', name, cloudValue ?? localValue);
      nextBase[name] = { l: '', c: cloudHash };
    } else if (localValue === undefined) {
      removes.push(name);
      note(pushChanges, 'removeCloud', name, cloudValue);
      delete nextBase[name];
    } else {
      writes.set(name, localValue);
      note(pushChanges, 'upload', name, localValue);
      nextBase[name] = { l: localHash, c: localHash };
    }
  }

  // What a pull really left on this device is what the next sync compares against the cloud.
  const rebase = async (names: string[], after: SyncItems) => {
    for (const name of names) {
      const value = after.get(name);
      if (value === undefined && nextBase[name]!.c === '') delete nextBase[name];
      else nextBase[name] = { l: value === undefined ? '' : await itemHash(value), c: nextBase[name]!.c };
    }
  };
  const settingsPulled = [...pulled].filter((name) => !isWorkspaceItem(name));
  const workspacePulled = [...pulled].filter(isWorkspaceItem);
  if (settingsPulled.length) {
    const applied = new Map(local);
    for (const name of settingsPulled) {
      const value = pulls.get(name);
      if (value === undefined) applied.delete(name);
      else applied.set(name, value);
    }
    const saved = await saveSettings(settingsFromItems(applied, settings), { fromSync: true });
    await rebase(settingsPulled, localItems(saved));
  }
  if (workspacePulled.length) {
    await applyWorkspaceItems(new Map(workspacePulled.map((name) => [name, pulls.get(name)])));
    await rebase(workspacePulled, (await readWorkspaceItems())?.items ?? new Map());
  }
  try {
    if (writes.size || removes.length) await store.update(gistId, writes, removes);
  } catch (error) {
    // The pulled items are already applied here, so keep their record even though the upload failed.
    if (pullChanges.length) await writeState({ ...state, history: withHistory(state.history, pullChanges) });
    throw error;
  }
  await writeState({
    ...state, gistId, base: nextBase, lastSyncAt: Date.now(), failure: undefined, forbidden: undefined,
    skipped: workspace?.skipped.length ? workspace.skipped : undefined,
    history: withHistory(state.history, [...pullChanges, ...pushChanges]),
  });
}

async function reconcileCurrent(): Promise<void> {
  const state = await readState();
  // After a rejected token only a new sign-in can help, so do not keep asking GitHub.
  if (!state.enabled || !state.token || state.failure === 'AUTH') return;
  try { await reconcileLocked(state); }
  catch (error) {
    console.warn('[TapTranslate] cloud sync failed:', error);
    const { failure, forbidden } = await failureAfter(state, error);
    await writeState({ ...(await readState()), failure, forbidden });
  }
}

/** Never throws: sync trouble is recorded for the settings page and must not fail a local save. */
export async function reconcileCloudSync(): Promise<void> {
  try {
    // Most users never sign in; they must not pay for a lock on every settings save.
    if (!(await readState()).enabled) return;
    await withSyncLock(reconcileCurrent);
  }
  catch (error) { console.warn('[TapTranslate] cloud sync unavailable:', error); }
}

/** Keeps the periodic sync alive across browser restarts without resetting a running schedule. */
export async function scheduleCloudSync(): Promise<void> {
  const { enabled } = await readState();
  if (!enabled) await chrome.alarms.clear(SYNC_ALARM);
  else if (!(await chrome.alarms.get(SYNC_ALARM))) await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_PERIOD_MINUTES });
}

/**
 * Turns sync on with a token from the GitHub device login and runs the first sync.
 * Rejects only when the token cannot be used at all; later sync trouble is recorded in the status.
 */
export async function signInCloudSync(token: string): Promise<void> {
  const login = await new SyncGist(token).login();
  await withSyncLock(async () => {
    const previous = await readState();
    const sameAccount = previous.login === login;
    await writeState({
      enabled: true, token, login,
      gistId: sameAccount ? previous.gistId : undefined,
      base: sameAccount ? previous.base : {},
      lastSyncAt: previous.lastSyncAt,
      history: sameAccount ? previous.history : undefined,
    });
    await scheduleCloudSync();
    await reconcileCurrent();
  });
}

async function deleteCloudGist(state: CloudSyncState): Promise<void> {
  if (!state.token) return;
  const store = new SyncGist(state.token);
  const id = state.gistId ?? await store.find();
  if (!id) return;
  try { await store.remove(id); }
  catch (error) { if (!(error instanceof BackupError && error.code === 'NOT_FOUND')) throw error; }
}

/**
 * Forgets the token on this device; this device's settings always stay as they are.
 * The cloud gist stays too unless deleteCloud is set; if deleting fails the device stays signed in so the user can retry.
 */
export function signOutCloudSync({ deleteCloud = false }: { deleteCloud?: boolean } = {}): Promise<void> {
  return withSyncLock(async () => {
    if (deleteCloud) await deleteCloudGist(await readState());
    await writeState({ enabled: false, base: {} });
    await scheduleCloudSync();
  });
}

export async function cloudSyncStatus(): Promise<CloudSyncStatus> {
  const { enabled, login, lastSyncAt, failure, history, skipped } = await readState();
  return { enabled, login, lastSyncAt, failure, history, skipped };
}
