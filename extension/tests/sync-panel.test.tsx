// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncPanel } from '../entrypoints/workspace/settings/sync-panel';
import { cloudSyncStatus, reconcileCloudSync, signInCloudSync, signOutCloudSync, type CloudSyncStatus } from '../lib/sync/cloud-sync';
import { GitHubAuthError, startDeviceLogin, waitForDeviceToken } from '../lib/sync/github-auth';
import { createDefaultSettings } from '../lib/settings/schema';

const config = vi.hoisted(() => ({ id: 'client' }));
vi.mock('../lib/sync/github-client', () => ({ get GITHUB_CLIENT_ID() { return config.id; } }));
vi.mock('../lib/i18n', () => ({ getUiMessage: (key: string, subs?: unknown[]) => (subs?.length ? `${key}:${subs.join(',')}` : key) }));
vi.mock('../lib/settings/storage', () => ({ getSettings: vi.fn(async () => (await import('../lib/settings/schema')).createDefaultSettings()) }));
vi.mock('../ui/dialog', () => ({
  Dialog: ({ id, open, children }: { id: string; open: boolean; children: React.ReactNode }) => (open ? <div id={id}>{children}</div> : null),
}));
vi.mock('../lib/sync/cloud-sync', () => ({
  cloudSyncStatus: vi.fn(), signInCloudSync: vi.fn(), signOutCloudSync: vi.fn(), reconcileCloudSync: vi.fn(),
}));
vi.mock('../lib/sync/github-auth', async () => ({
  ...(await vi.importActual<object>('../lib/sync/github-auth')),
  startDeviceLogin: vi.fn(), waitForDeviceToken: vi.fn(),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const off: CloudSyncStatus = { enabled: false };
const device = { deviceCode: 'd', userCode: 'ABCD-1234', verificationUri: 'https://github.com/login/device', intervalSeconds: 5, expiresAt: Date.now() + 1e6 };
let root: Root;
let container: HTMLElement;
const onSynced = vi.fn();
const report = vi.fn();

async function mount(status: CloudSyncStatus, dirty = false) {
  vi.mocked(cloudSyncStatus).mockResolvedValue(status);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<SyncPanel dirty={dirty} disabled={false} onSynced={onSynced} report={report} />));
}
const button = (id: string) => document.querySelector<HTMLButtonElement>(`#${id}`)!;
const text = () => container.textContent ?? '';

beforeEach(() => {
  vi.clearAllMocks();
  config.id = 'client';
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

describe('GitHub sync panel', () => {
  it('shows the code while waiting, then signs in and hands the merged settings to the form', async () => {
    let approve!: (token: string) => void;
    vi.mocked(startDeviceLogin).mockResolvedValue(device);
    vi.mocked(waitForDeviceToken).mockReturnValue(new Promise(resolve => { approve = resolve; }));
    vi.mocked(signInCloudSync).mockResolvedValue();
    await mount(off);
    expect(button('syncNowBtn')).toBeNull();
    await act(async () => button('syncSignInBtn').click());
    expect(text()).toContain('ABCD-1234');
    expect(container.querySelector<HTMLAnchorElement>('#syncDeviceCode a')!.href).toBe('https://github.com/login/device');
    await act(async () => approve('gho_token'));
    expect(signInCloudSync).toHaveBeenCalledWith('gho_token');
    expect(onSynced).toHaveBeenCalledWith(createDefaultSettings());
    expect(report).toHaveBeenCalledWith('syncEnabled');
    expect(text()).not.toContain('ABCD-1234');
  });

  it('explains a denied login and lets the user cancel without an error', async () => {
    vi.mocked(startDeviceLogin).mockResolvedValue(device);
    vi.mocked(waitForDeviceToken).mockRejectedValueOnce(new GitHubAuthError('DENIED'));
    await mount(off);
    await act(async () => button('syncSignInBtn').click());
    expect(container.querySelector('#syncError')?.textContent).toBe('syncErrorDENIED');
    expect(signInCloudSync).not.toHaveBeenCalled();

    vi.mocked(waitForDeviceToken).mockImplementationOnce((_login, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new GitHubAuthError('ABORTED')));
    }));
    await act(async () => button('syncSignInBtn').click());
    await act(async () => button('syncCancelBtn').click());
    expect(container.querySelector('#syncError')).toBeNull();
    expect(button('syncSignInBtn')).not.toBeNull();
  });

  it('cannot sign in when the build has no client id', async () => {
    config.id = '';
    await mount(off);
    expect(container.querySelector('#syncNotConfigured')?.textContent).toBe('syncNotConfigured');
    expect(button('syncSignInBtn').getAttribute('aria-disabled')).toBe('true');
  });

  it('does not change sync while the form has unsaved edits', async () => {
    await mount({ enabled: true, login: 'octo', lastSyncAt: 1 }, true);
    expect(text()).toContain('backupUnsaved');
    expect(button('syncNowBtn').getAttribute('aria-disabled')).toBe('true');
    expect(button('syncSignOutBtn').getAttribute('aria-disabled')).toBe('true');
  });

  it('syncs now and signs out while signed in', async () => {
    vi.mocked(reconcileCloudSync).mockResolvedValue();
    vi.mocked(signOutCloudSync).mockResolvedValue();
    await mount({ enabled: true, login: 'octo', lastSyncAt: 1 });
    expect(container.querySelector('#syncStatus')?.textContent).toContain('syncSignedInAs:octo');
    await act(async () => button('syncNowBtn').click());
    expect(reconcileCloudSync).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith('syncDone');
    await act(async () => button('syncSignOutBtn').click());
    expect(signOutCloudSync).not.toHaveBeenCalled();
    await act(async () => button('syncSignOutKeepBtn').click());
    expect(signOutCloudSync).toHaveBeenCalledTimes(1);
    expect(signOutCloudSync).toHaveBeenCalledWith();
  });

  it('offers to delete the cloud data on sign out, and links to the GitHub authorizations page', async () => {
    vi.mocked(signOutCloudSync).mockResolvedValue();
    await mount({ enabled: true, login: 'octo', lastSyncAt: 1 });
    await act(async () => button('syncSignOutBtn').click());
    expect(document.querySelector<HTMLAnchorElement>('#syncRevokeLink')!.href).toBe('https://github.com/settings/applications');
    await act(async () => button('syncSignOutDeleteBtn').click());
    expect(signOutCloudSync).toHaveBeenCalledWith({ deleteCloud: true });
    expect(report).toHaveBeenCalledWith('syncDisabledDeleted');
  });

  it('closes the sign-out dialog without signing out when cancelled', async () => {
    await mount({ enabled: true, login: 'octo', lastSyncAt: 1 });
    await act(async () => button('syncSignOutBtn').click());
    await act(async () => button('syncSignOutCancelBtn').click());
    expect(signOutCloudSync).not.toHaveBeenCalled();
  });

  it('lists the recent syncs with what moved, or says nothing has moved yet', async () => {
    await mount({ enabled: true, login: 'octo', lastSyncAt: 1, history: [
      { at: 1_700_000_000_000, changes: [
        { op: 'upload', kind: 'provider', label: 'My API' }, { op: 'upload', kind: 'active' },
        { op: 'download', kind: 'rule', label: 'a.com' }, { op: 'removeLocal', kind: 'rule', label: 'old.com' },
      ], more: 3 },
      { at: 1_699_000_000_000, changes: [{ op: 'removeCloud', kind: 'rule', label: 'b.com' }] },
    ] });
    const rows = [...container.querySelectorAll('#syncHistory li')].map(item => item.textContent ?? '');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('syncOpUpload: My API, syncKindActive');
    expect(rows[0]).toContain('syncOpDownload: syncKindRule:a.com');
    expect(rows[0]).toContain('syncOpRemoveLocal: syncKindRule:old.com');
    expect(rows[0]).toContain('syncHistoryMore:3');
    expect(rows[1]).toContain('syncOpRemoveCloud: syncKindRule:b.com');
    expect(container.querySelector('#syncAutoHint')?.textContent).toBe('syncAutoHint');
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount({ enabled: true, login: 'octo', lastSyncAt: 1 });
    expect(container.querySelector('#syncHistory')?.textContent).toContain('syncHistoryEmpty');
    act(() => root.unmount());
    document.body.replaceChildren();
    await mount(off);
    expect(container.querySelector('#syncHistory')).toBeNull();
  });

  it('names styles, glossaries and favorites in the history and warns about data left out for size', async () => {
    await mount({ enabled: true, login: 'octo', lastSyncAt: 1, history: [
      { at: 1_700_000_000_000, changes: [
        { op: 'upload', kind: 'style', label: 'Pirate' }, { op: 'download', kind: 'glossary', label: 'Terms' }, { op: 'upload', kind: 'favorites' },
      ] },
    ], skipped: [{ kind: 'glossary', label: 'Huge' }, { kind: 'favorites' }] });
    const row = container.querySelector('#syncHistory li')!.textContent ?? '';
    expect(row).toContain('syncOpUpload: syncKindStyle:Pirate, syncKindFavorites');
    expect(row).toContain('syncOpDownload: syncKindGlossary:Terms');
    const status = container.querySelector('#syncStatus')!.textContent ?? '';
    expect(status).toContain('syncSkippedGlossary:Huge');
    expect(status).toContain('syncSkippedFavorites');
  });

  it('asks to sign in again after GitHub rejected the token instead of claiming success', async () => {
    await mount({ enabled: true, login: 'octo', failure: 'AUTH', lastSyncAt: 1 });
    expect(container.querySelector('#syncStatus')?.textContent).toContain('syncFailureAUTH');
    expect(button('syncSignInBtn').textContent).toContain('syncSignInAgain');
    expect(button('syncNowBtn').getAttribute('aria-disabled')).toBe('true');
  });
});
