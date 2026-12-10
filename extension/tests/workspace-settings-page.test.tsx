// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceApp } from '../entrypoints/workspace/app';
import type { Settings } from '../lib/types';
import { shippedMessages } from './helpers/shipped-messages';
import { provider, settingsWith } from './helpers/workspace-settings';

const storage = vi.hoisted(() => ({ getSettings: vi.fn(), saveSettings: vi.fn() }));
vi.mock('../lib/settings/storage', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSettings: storage.getSettings,
  saveSettings: storage.saveSettings,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has no CSS.escape, which Astryx dialogs call while mounting, nor CSS.supports, which its selects call.
Object.assign(globalThis, { CSS: { escape: (value: string) => value, supports: () => false } });
vi.setConfig({ testTimeout: 30_000 });
HTMLDialogElement.prototype.showModal = function showModal() {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function close() {
  this.removeAttribute('open');
};

let root: Root;
let container: HTMLElement;
let permissions: ReturnType<typeof stubChrome>;

function stubChrome() {
  const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  const access = { contains: vi.fn(async () => true), request: vi.fn(async () => true), onAdded: event(), onRemoved: event() };
  vi.stubGlobal('chrome', {
    permissions: access,
    runtime: { getURL: (path: string) => path },
    i18n: { getMessage: shippedMessages('en') },
    storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
    extension: { inIncognitoContext: false },
  });
  return access;
}

const wait = (ms = 20) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
async function until(check: () => boolean, label: string) {
  for (let attempt = 0; attempt < 400 && !check(); attempt++) await wait();
  if (!check()) throw new Error(`timed out waiting for ${label}`);
}
async function mount(hash: string, settings: Settings) {
  window.location.hash = hash;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<WorkspaceApp settings={settings} />);
  });
}
/** Moves to another route and waits until it is shown: the router renders the change after the browser's hashchange event. */
async function go(hash: string, shown: () => boolean) {
  await act(async () => {
    window.location.hash = hash;
  });
  await until(shown, hash);
}
const section = (name: string) => container.querySelector<HTMLElement>(`#section-${name}`);
const interval = () => container.querySelector<HTMLInputElement>('#inputTranslateInterval input')!;
const saveButton = () => container.querySelector<HTMLButtonElement>('#saveBtn')!;
const canSave = () => !(saveButton().disabled || saveButton().getAttribute('aria-disabled') === 'true');
async function type(field: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  permissions = stubChrome();
  storage.getSettings.mockReset();
  storage.saveSettings.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  window.location.hash = '';
  vi.unstubAllGlobals();
});

describe('settings inside the workspace', () => {
  it('lets the user retry all-HTTPS access without saving settings or enabling input translation', async () => {
    permissions.contains.mockResolvedValue(false);
    permissions.request.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await mount('#/settings/connection', settingsWith([provider('a', 'model-a')]));
    const button = () => container.querySelector<HTMLButtonElement>('#grantServiceAccess');
    await until(() => button() !== null, 'service access button');
    expect(chrome.permissions.request).not.toHaveBeenCalled();
    await act(async () => { button()!.click(); });
    expect(section('connection')?.textContent).toContain('You can still authorize individual API hosts');
    await act(async () => { button()!.click(); });
    expect(permissions.request.mock.calls).toEqual([
      [{ origins: ['https://*/*'] }], [{ origins: ['https://*/*'] }],
    ]);
    expect(container.querySelector('#serviceAccessHint')?.textContent).toContain('Access to all HTTPS sites is granted');
    expect(button()).toBeNull();
    expect(container.querySelector<HTMLInputElement>('#inputTranslateEnabled input')?.checked).toBe(false);
    expect(storage.saveSettings).not.toHaveBeenCalled();

    const [onRemoved] = vi.mocked(chrome.permissions.onRemoved.addListener).mock.calls.at(-1)!;
    await act(async () => { onRemoved({ origins: ['https://*/*'] }); });
    expect(button()).not.toBeNull();
    expect(chrome.permissions.request).toHaveBeenCalledTimes(2);
  });

  it('shows the section named by the route under the section title', async () => {
    await mount('#/settings/reading', settingsWith([provider('a', 'model-a')]));
    await until(() => section('reading') !== null, 'reading section');
    expect(container.querySelector('h1')?.textContent).toBe('Reading');
    expect(section('reading')!.hidden).toBe(false);
    expect(section('connection')!.hidden).toBe(true);
    expect(section('sites')!.hidden).toBe(true);
    expect(section('data')!.hidden).toBe(true);

    await go('#/settings/data', () => container.querySelector('h1')?.textContent === 'Data');
    expect(container.querySelector('h1')?.textContent).toBe('Data');
    expect(section('data')!.hidden).toBe(false);
    expect(section('reading')!.hidden).toBe(true);
  });

  it('names each section once, in the page title, and not again inside the section', async () => {
    await mount('#/settings/connection', settingsWith([provider('a', 'model-a')]));
    await until(() => section('data') !== null, 'sections');
    expect(container.querySelectorAll('.section-head h2')).toHaveLength(0);
    expect(container.querySelectorAll('h1')).toHaveLength(1);
  });

  it('keeps an unsaved edit while moving between sections', async () => {
    await mount('#/settings/reading', settingsWith([provider('a', 'model-a')]));
    await until(() => section('reading') !== null, 'reading section');
    expect(canSave()).toBe(false);

    await type(interval(), '1500');
    expect(canSave()).toBe(true);

    await go('#/settings/sites', () => section('sites')!.hidden === false);
    await go('#/settings/reading', () => section('reading')!.hidden === false);
    expect(interval().value).toBe('1500');
    expect(canSave()).toBe(true);
  });

  it('updates the rest of the workspace as soon as the settings are saved', async () => {
    const initial = settingsWith([provider('a', 'model-a')]);
    const saved = { ...initial, uiLocale: 'zh-CN' as const };
    storage.saveSettings.mockResolvedValue(saved);
    await mount('#/settings/reading', initial);
    await until(() => section('reading') !== null, 'reading section');
    expect(container.querySelector('nav button[aria-haspopup]')?.textContent).toBe('Mine');

    await type(interval(), '1500');
    await act(async () => {
      saveButton().click();
    });
    await until(() => container.querySelector('nav button[aria-haspopup]')?.textContent === '我的', 'workspace language update');
    expect(storage.saveSettings).toHaveBeenCalledTimes(1);
    expect(document.documentElement.lang).toBe('zh-CN');
  });
});
