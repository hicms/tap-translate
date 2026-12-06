// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncPanel } from '../entrypoints/options/sync-panel';
import { CloudSyncError, cloudSyncStatus, enableCloudSync, type CloudSyncStatus } from '../lib/sync/cloud-sync';
import { createDefaultSettings } from '../lib/settings/schema';

vi.mock('../lib/i18n', () => ({ getUiMessage: (key: string) => key }));
vi.mock('../lib/settings/storage', () => ({ getSettings: vi.fn(async () => (await import('../lib/settings/schema')).createDefaultSettings()) }));
vi.mock('../lib/sync/cloud-sync', async () => ({
  ...(await vi.importActual<object>('../lib/sync/cloud-sync')),
  cloudSyncStatus: vi.fn(),
  enableCloudSync: vi.fn(),
  disableCloudSync: vi.fn(),
  reconcileCloudSync: vi.fn(),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const off: CloudSyncStatus = { enabled: false, locked: false, cloudHasData: false, skipped: 0 };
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
const button = (id: string) => container.querySelector<HTMLButtonElement>(`#${id}`)!;
async function type(value: string) {
  const input = container.querySelector<HTMLInputElement>('#syncPassphrase input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

describe('cloud sync panel', () => {
  it('turns sync on with the typed passphrase and hands the merged settings to the form', async () => {
    vi.mocked(enableCloudSync).mockResolvedValue();
    await mount(off);
    expect(button('syncSubmitBtn').textContent).toContain('syncTurnOn');
    expect(button('syncSubmitBtn').disabled).toBe(true);
    await type('correct horse battery');
    expect(button('syncSubmitBtn').disabled).toBe(false);
    await act(async () => button('syncSubmitBtn').click());
    expect(enableCloudSync).toHaveBeenCalledWith('correct horse battery', { reset: false });
    expect(onSynced).toHaveBeenCalledWith(createDefaultSettings());
    expect(report).toHaveBeenCalledWith('syncEnabled');
  });

  it('offers to join when another device already synced, and explains a wrong passphrase', async () => {
    vi.mocked(enableCloudSync).mockRejectedValue(new CloudSyncError('PASSWORD'));
    await mount({ ...off, cloudHasData: true });
    expect(button('syncSubmitBtn').textContent).toContain('syncJoin');
    await type('not the passphrase');
    await act(async () => button('syncSubmitBtn').click());
    expect(container.querySelector('#syncError')?.textContent).toBe('syncErrorPASSWORD');
    expect(onSynced).not.toHaveBeenCalled();
  });

  it('asks for the new passphrase when credentials are locked and can reset it', async () => {
    vi.mocked(enableCloudSync).mockResolvedValue();
    await mount({ enabled: true, locked: true, cloudHasData: true, skipped: 0 });
    expect(container.querySelector('#syncStatus')?.textContent).toContain('syncStatusLocked');
    expect(button('syncSubmitBtn').textContent).toContain('syncUnlock');
    expect(button('syncNowBtn').disabled).toBe(true);
    await act(async () => button('syncResetToggle').click());
    await type('another staple passphrase');
    await act(async () => button('syncSubmitBtn').click());
    expect(enableCloudSync).toHaveBeenCalledWith('another staple passphrase', { reset: true });
  });

  it('does not change sync while the form has unsaved edits', async () => {
    await mount(off, true);
    expect(container.textContent).toContain('backupUnsaved');
    await type('correct horse battery');
    expect(button('syncSubmitBtn').disabled).toBe(true);
  });

  it('reports a recorded sync failure instead of claiming success', async () => {
    await mount({ enabled: true, locked: false, cloudHasData: true, skipped: 2, failure: 'QUOTA', lastSyncAt: 1 });
    expect(container.querySelector('#syncStatus')?.textContent).toContain('syncFailureQUOTA');
    expect(container.querySelector('#syncStatus')?.textContent).toContain('syncSkipped');
  });
});
